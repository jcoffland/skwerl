import {ACTIVE}                        from '../engine/VoicePool.js'
import {GATE, FREQ, VEL, PRES}         from '../engine/note.js'
import Random                          from '../algo/Random.js'
import PlayHead, {playInput}           from '../algo/PlayHead.js'

const clamp01 = x => x < 0 ? 0 : 1 < x ? 1 : x

// Inspector choices: 0 = omni + the 16 channels.  The scales and the pitch
// classes are named sets (see engine/enums.js)
const CHANNELS = {0: 'Omni'}
for (let c = 1; c <= 16; c++) CHANNELS[c] = 'Ch' + c


// Sequenced polyphonic note source.  Notes live in config.data (persisted) and
// are edited via the generic `edit` command; the audio side rebuilds a
// per-voice schedule in onEdit().  It roots its own voice domain (polySource)
// and drives that pool: marking voices active/releasing and writing
// gate/freq/vel/pres per sample.
//
// `gate` starts it and `play` says what follows (see PlayHead); the loop
// markers are the span it runs over.  With no gate wired the looping modes
// free-run against the song's own beat count, so the pattern stays on the
// transport's grid.
export default class PianoRoll {
  constructor(ctx) {
    // Notes it may sound at once, and the slots the pool carries for them --
    // twice as many, so a note's release rings on while its replacement starts
    // (see VoicePool).  The coloring stops at the notes; the rest is that
    // headroom, and the preview auditions on what is left over.
    this.maxVoices = ctx.nVoices || ctx.voices.length
    this.nSlots    = ctx.voices.length
    this.head      = new PlayHead
    // A stream of this roll's own, from the engine's seed source -- not
    // `Math.random`, which every component in the patch would be drawing from
    // at once (see algo/seed.js).  NOT reset with the rest: a reset is a
    // transport event, and re-seeding there would make the same pass repeat.
    this.rand      = new Random(ctx.nextSeed?.() ?? 1)
    this.reset()
  }


  static get config() {
    return {
      polySource: true,

      inputs: {
        // Structural: it decides how wide everything downstream is (see MIDIIn).
        // The greedy voice colouring is rebuilt from it, which _build does by
        // replaying onEdit after a resize.
        voices: {
          type: 'scalar', port: false, structural: true, format: 'uint',
          min: 1, max: 16, step: 1, default: 8,
        },
        phase: {type: 'signal'},
        gate:  {type: 'signal', note: 'gate'},       // rising edge = play from the top
        play:  playInput('loop'),
        start: {type: 'signal', min: 0, max: 1, default: 0},
        end:   {type: 'signal', min: 0, max: 1, default: 1},
      },

      outputs: {note: {type: 'note'}},

      // The roll itself: the pattern on show, drawn and edited.  Named for
      // what it holds, not for the position the worker pushes to it.
      state: {pattern: {}},

      // Persistent, edited via the `edit` command.  len is in beats; each note
      // is {t, dur} in beats, note 0-127, vel/pres 0-1, glide 0-1 (portamento
      // from the previous pitch, as a fraction of the note's dur), chance 0-1
      // (how likely it is to sound, rolled per pass) and range 0-1 (how far
      // its velocity may wander, rolled with it).
      data: {
        patterns:  [{len: 16, notes: []}],
        pattern:   0,
        scale:     'Chromatic',   // UI-only: scale-view highlighting/snap
        root:      0,
        scaleLock: true,
        channel:   0,             // UI-only: 0 = omni, 1-16 record/export filter
        // Editor settings, kept here so they survive closing the panel and are
        // one setting however many places draw the roll (cf. Beat Seq's `div`)
        snap:      0.25,          // the grid an edit lands on, in beats
        // the open expression lane: '' vel pres glide chance range
        lane:      '',
        fold:      false,         // show only the pitches that have notes
      },

      // The one data setting that is not an editing pref: which channel to
      // listen to is about the instrument and not about the picture, and the
      // editor's toolbar is for what is done to the notes.  The inspector is
      // where a `controls` entry is reached (see components/CompControls.vue).
      controls: [
        {path: ['channel'], label: 'MIDI channel', ui: 'select',
          choices: Object.keys(CHANNELS).map(Number), labels: CHANNELS},
      ],
    }
  }


  reset() {
    this.head.reset()
    this.slots        = []
    this.len          = 0
    this.pos          = 0
    this.clock        = 0           // beats, from a wired phase input
    this.phasePrev    = 0           // last clock phase, for delta integration
    this.previewNotes = new Map()   // note -> voice, currently auditioned
    this.previewQueue = []          // pending {n, on} from onNote
    // Per SLOT, not per note: `process` walks every voice the pool carries,
    // the release headroom and the preview's spares included
    this.playing     = new Array(this.nSlots).fill(false)
    // `live` and `rvel` are rolled once per onset: whether this occurrence of
    // the note sounds, and the velocity it sounds at (see process)
    this.hold        = Array.from({length: this.nSlots},
      () => ({freq: 0, vel: 0, pres: 0, curT: null, live: true, rvel: 0,
        gFrom: 0, gTo: 0, gTime: 0, gPos: 0}))
  }


  noteFreq(n) {return 440 * Math.pow(2, (n - 69) / 12)}


  // Greedy interval coloring: assign notes to voices so each voice holds a
  // sorted, non-overlapping list.  Rebuilt on every edit.
  //
  // A voice not used yet is taken before any that is merely FREE, so a line
  // rotates through the roster instead of landing on voice 0 every time.  That
  // is what a keyboard does (VoicePool._nextVoice prefers an idle voice), and
  // it is what the release headroom is for: reusing the voice a note just
  // finished on re-attacks it, and the tail that should have rung there is gone
  // -- measured at 26 dB of a 2s release on two notes a beat apart.
  //
  // Room is then measured on the CIRCLE rather than the line, because the
  // pattern loops: the note ending at the pattern's end is next to the one
  // starting at 0, and one voice holding both cuts that tail every pass.  So a
  // candidate is scored by the tighter of the gap BEFORE it and the gap after
  // it to whatever the wrap brings back, and the widest wins.  (The loop range
  // is a pair of signals read per sample, so the only wrap knowable here is the
  // pattern's own.)
  onEdit(config) {
    const {patterns, pattern} = config.data
    const pat = patterns[pattern]
    this.len  = pat.len || 0

    // A note with no pitch is not a note: `noteFreq` of one is NaN, and a NaN
    // on the freq lane is a NaN in the bus (see docs, the NaN trap)
    const notes = pat.notes
      .filter(n => 0 < n.dur && isFinite(n.note))
      .slice()
      .sort((a, b) => a.t - b.t)

    const slots    = []
    const voiceEnd = []
    const voiceOn  = []   // each voice's first onset: what the wrap brings back

    for (const n of notes) {
      const end = Math.min(n.t + n.dur, this.len)
      if (end <= n.t) continue

      let v = -1

      if (voiceEnd.length < this.maxVoices) {      // one not used yet
        v = voiceEnd.length
        voiceEnd.push(0)
        voiceOn.push(n.t)
        slots.push([])

      } else {
        // The widest room, before and after, whichever of the two is tighter.
        // Negative before it is a steal, which cuts the note it takes the voice
        // from short -- so a voice whose last note starts at this very instant
        // is no candidate at all: there would be nothing left of it.  Where
        // none of them is (a chord too big for the voice count) the note that
        // does not fit is the one dropped, rather than both being lost.
        let best = -Infinity

        for (let i = 0; i < voiceEnd.length; i++) {
          const prev = slots[i][slots[i].length - 1]
          if (prev.t == n.t) continue

          const room = Math.min(n.t - voiceEnd[i],
            this.len - end + voiceOn[i])

          if (best < room) {
            best = room
            v    = i
          }
        }

        if (v < 0) continue
      }

      // Keep each voice non-overlapping so lookup stays a binary search
      const slot = slots[v]
      if (slot.length && n.t < slot[slot.length - 1].end)
        slot[slot.length - 1].end = n.t

      slot.push({
        t:    n.t,
        end,
        freq:  this.noteFreq(n.note),
        vel:   n.vel ?? 0.8,
        pres:  n.pres ?? 0,
        glide: (n.glide ?? 0) * n.dur,   // portamento time, in beats
        // Decided per PASS rather than stored: how likely this note is to
        // sound at all, and how far its velocity may wander from `vel`
        chance: n.chance ?? 1,
        range:  n.range ?? 0,
      })
      voiceEnd[v] = end
    }

    this.slots = slots
  }


  activeAt(slot, pos) {
    let lo = 0
    let hi = slot.length - 1

    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const ev  = slot[mid]
      if (pos < ev.t) hi = mid - 1
      else if (ev.end <= pos) lo = mid + 1
      else return ev
    }

    return null
  }


  update(config, ctx) {
    if (this.len) ctx.update(config.state.pattern._index, this.pos / this.len)
  }


  process(inputs, outputs, ctx) {
    const nv   = ctx.voices.length
    const note = outputs.note
    const len  = this.len

    if (!len) {
      for (let v = 0; v < nv; v++)
        for (let l = 0; l < note[v].length; l++) note[v][l].fill(0)
      return
    }

    const phase     = inputs.phase
    const loopA     = inputs.start
    const loopB     = inputs.end
    const gateIn    = inputs.gate
    const play      = inputs.play
    const head      = this.head
    const clockConn = phase.connected
    const gateConn  = gateIn.connected
    const playing   = this.playing
    playing.fill(false)

    // Ungated, the looping modes free-run from the song's own beat 0; trigger
    // and one-shot have nothing to start them, so they sit idle
    if (!gateConn) {
      if (play == 'loop' || play == 'bounce') head.run(0, 1, ctx.beat)
      else head.playing = false
    }

    let clock = this.clock
    let beat  = ctx.beat

    for (let s = 0; s < _BLOCK_; s++) {
      // Loop range [lo, hi) in beats, from the start/end inputs
      const lo   = clamp01(loopA[0][s]) * len
      const hi   = clamp01(loopB[0][s]) * len
      const span = hi - lo

      beat += ctx.bps[s]
      let now

      // A wired clock is a per-beat phase with no absolute position, so its
      // beats are accumulated here; ctx.beat is the song's own count, which is
      // what an ungated pattern locks to
      if (clockConn) {
        let d = phase[0][s] - this.phasePrev
        if (d < -0.5) d += 1
        else if (0.5 < d) d -= 1
        this.phasePrev = phase[0][s]
        now = clock += d
      } else now = beat + ctx.grooveOut[s]

      if (gateConn) head.gate(gateIn[0][s], play, now, 1)
      head.at(now, 1, span, play)
      this.pos = span <= 0 ? lo : lo + head.pos

      for (let v = 0; v < nv; v++) {
        const slot = this.slots[v]
        const on   = head.playing && slot ? this.activeAt(slot, this.pos) : null
        const hold = this.hold[v]
        // Onset-keyed rising edge: a voice's slots are non-overlapping with
        // distinct onsets, so on.t identifies the held note and survives an
        // edit rebuilding slots (object identity would falsely retrigger).
        const trig = on && on.t !== hold.curT

        if (on) {
          if (trig) {                        // note start: arm any glide ramp
            if (0 < on.glide && 0 < hold.freq) {
              hold.gFrom = hold.freq
              hold.gTo   = on.freq
              hold.gTime = on.glide
              hold.gPos  = 0
            } else hold.gTime = 0
            hold.curT = on.t

            // Rolled HERE and nowhere else: once per onset, so the answer
            // holds for the note's whole length and a new pass over the same
            // note asks again.  That is what makes a looping pattern vary.
            hold.live = 1 <= on.chance || this.rand.unit() < on.chance
            hold.rvel = on.range
              ? clamp01(on.vel + this.rand.bipolar() * on.range)
              : on.vel
          }

          if (0 < hold.gTime && hold.gPos < hold.gTime) {
            hold.freq  = hold.gFrom +
              (hold.gTo - hold.gFrom) * (hold.gPos / hold.gTime)
            hold.gPos += ctx.bps[s]
          } else hold.freq = on.freq

          if (hold.live) {
            hold.vel   = hold.rvel
            hold.pres  = on.pres
            playing[v] = true
          }

        } else hold.curT = null            // gap: next hit re-arms glide

        // Drop the gate on the onset sample so adjacent notes retrigger the
        // downstream envelope (it attacks on a gate rising edge).  A note that
        // lost its roll never raises it at all.
        note[v][GATE][s] = on && hold.live && !trig ? 1 : 0
        note[v][FREQ][s] = hold.freq
        note[v][VEL][s]  = hold.vel
        note[v][PRES][s] = hold.pres
      }
    }

    this.clock = clock
    this.updateVoices(ctx, nv, playing)
    this.preview(outputs, ctx, nv, playing)
  }


  // Live audition (draw/record/key), triggered like a MIDI key via onNote()
  // (not a port).  Payload is {n, on}; a plain number is back-compat
  // (n >= 0 = note on, negative = all notes off).
  onNote(v) {
    if (typeof v == 'number') v = {n: v, on: v >= 0}
    this.previewQueue.push(v)
  }


  // Audition held notes (draw/record/key) on spare voices, polyphonically
  preview(outputs, ctx, nv, playing) {
    const pn = this.previewNotes

    for (const req of this.previewQueue) {
      if (req.n < 0) pn.clear()
      else if (req.on) {
        if (!pn.has(req.n)) pn.set(req.n, this.spareVoice(nv, playing))
      } else pn.delete(req.n)
    }
    this.previewQueue.length = 0

    for (const [n, v] of pn) {
      const note = outputs.note[v]
      note[GATE].fill(1)
      note[FREQ].fill(this.noteFreq(n))
      note[VEL].fill(0.8)
      note[PRES].fill(0)
      ctx.voices[v].state = ACTIVE
      ctx.voices[v].live  = true
    }
  }


  // Highest voice not used by the sequencer this block nor another preview note
  spareVoice(nv, playing) {
    for (let v = nv - 1; 0 <= v; v--)
      if (!playing[v] && !this.previewHas(v)) return v
    return nv - 1
  }


  previewHas(v) {
    for (const pv of this.previewNotes.values()) if (pv == v) return true
    return false
  }


  // Mark a voice ACTIVE while the sequencer is sounding it, and claim it live so
  // the pool cannot retire one mid-note.
  //
  // What happens AFTER the note is the pool's, not this component's: it holds a
  // voice through ACTIVE -> GRACE -> IDLE for as long as anything downstream
  // keeps it live -- an envelope in its release, a string still ringing -- and
  // gives it 50ms of grace besides (see VoicePool.processInputs).
  //
  // This used to retire the voice here instead, reading `voice.live` to decide
  // whether anything still wanted it.  That read is ALWAYS false: the pool runs
  // before the components and resets `live` to `voice.on`, which a roll-rooted
  // pool never sets -- so the envelope's claim from the previous block was
  // already gone by the time this looked.  Every voice was cut on the last
  // sample of its note, taking its release and any tail after it, and the one
  // voice that escaped was voice 0, which is `keep` and so was exempt.  Which
  // is exactly what it sounded like: the first note rang on and every other one
  // stopped dead.
  updateVoices(ctx, nv, playing) {
    for (let v = 0; v < nv; v++)
      if (playing[v]) {
        ctx.voices[v].state = ACTIVE
        ctx.voices[v].live  = true
      }
  }
}
