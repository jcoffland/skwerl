import {IDLE, ACTIVE} from '../engine/VoicePool.js'

const clamp01 = x => x < 0 ? 0 : 1 < x ? 1 : x


// Sequenced polyphonic note source.  Notes live in config.data (persisted) and
// are edited via the generic `edit` command; the audio side rebuilds a
// per-voice schedule in onEdit().  It roots its own voice domain (polySource)
// and drives that pool: marking voices active/releasing and writing
// gate/freq/note/vel per sample.
export default class PianoRoll {
  constructor(ctx) {
    this.maxVoices = ctx.voices.length
    this.reset()
  }


  static get config() {
    return {
      name:       'Piano Roll',
      cat:        'i/o',
      polySource: true,
      width:      8,
      height:     4,
      resize:     {minX: 4, maxX: 24, minY: 3, maxY: 12},

      inputs: {
        phase:     {type: 'signal'},
        start:     {type: 'signal'},   // transport: rising edge = play from top
        stop:      {type: 'signal'},   // transport: rising edge = halt
        loopStart: {type: 'signal', min: 0, max: 1, default: 0},
        loopEnd:   {type: 'signal', min: 0, max: 1, default: 1},
      },

      outputs: {
        gate: {type: 'signal'},
        freq: {type: 'signal'},
        note: {type: 'signal'},
        vel:  {type: 'signal'},
      },

      state: {playhead: {}},

      // Persistent, edited via the `edit` command.  len is in beats; each note
      // is {t, dur} in beats, note 0-127, vel 0-1.
      data: {
        patterns: [{len: 16, notes: []}],
        pattern:  0,
      },

      ui: [{ui: 'pianoroll', state: 'playhead', l: 0, t: 0, r: 0, b: 0}],
    }
  }


  reset() {
    this.slots       = []
    this.len         = 0
    this.pos         = 0
    this.previewNote = -1
    this.previewReq  = -1
    this.previewVo   = 0
    this.running     = true
    this.startPrev   = 0
    this.stopPrev    = 0
    this.playing     = new Array(this.maxVoices).fill(false)
    this.hold        = Array.from({length: this.maxVoices},
      () => ({freq: 0, note: 0, vel: 0}))
  }


  noteFreq(n) {return 440 * Math.pow(2, (n - 69) / 12)}


  // Greedy interval coloring: assign notes to voices so each voice holds a
  // sorted, non-overlapping list.  Rebuilt on every edit.
  onEdit(config) {
    const {patterns, pattern} = config.data
    const pat = patterns[pattern]
    this.len  = pat.len || 0

    const notes = pat.notes
      .filter(n => 0 < n.dur)
      .slice()
      .sort((a, b) => a.t - b.t)

    const slots    = []
    const voiceEnd = []

    for (const n of notes) {
      const end = Math.min(n.t + n.dur, this.len)
      if (end <= n.t) continue

      // Free voice, else a new one, else steal the earliest-ending
      let v = voiceEnd.findIndex(e => e <= n.t)

      if (v < 0 && voiceEnd.length < this.maxVoices) {
        v = voiceEnd.length
        voiceEnd.push(0)
        slots.push([])
      }

      if (v < 0) {
        let best = Infinity
        for (let i = 0; i < voiceEnd.length; i++)
          if (voiceEnd[i] < best) {
            best = voiceEnd[i]
            v    = i
          }
      }

      // Keep each voice non-overlapping so lookup stays a binary search
      const slot = slots[v]
      if (slot.length && n.t < slot[slot.length - 1].end)
        slot[slot.length - 1].end = n.t

      slot.push({
        t:    n.t,
        end,
        freq: this.noteFreq(n.note),
        note: n.note,
        vel:  n.vel ?? 0.8,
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
    if (this.len) ctx.update(config.state.playhead._index, this.pos / this.len)
  }


  process(inputs, outputs, ctx) {
    const nv   = ctx.voices.length
    const gate = outputs.gate
    const freq = outputs.freq
    const note = outputs.note
    const vel  = outputs.vel
    const len  = this.len

    if (!len) {
      for (let v = 0; v < nv; v++) {
        gate[v].fill(0)
        freq[v].fill(0)
        note[v].fill(0)
        vel[v].fill(0)
      }
      return
    }

    const phase   = inputs.phase
    const ext     = phase.connected
    const loopA   = inputs.loopStart
    const loopB   = inputs.loopEnd
    const trigS   = inputs.start
    const trigP   = inputs.stop
    const playing = this.playing
    playing.fill(false)

    for (let s = 0; s < _BLOCK_; s++) {
      // Loop range [lo, hi) in beats, from the loopStart/loopEnd inputs
      const lo   = clamp01(loopA[0][s]) * len
      const hi   = clamp01(loopB[0][s]) * len
      const span = hi - lo

      // Transport triggers (rising edge): start plays from top, stop halts
      const sVal = trigS[0][s]
      const pVal = trigP[0][s]
      if (this.startPrev <= 0 && 0 < sVal) {
        this.running = true
        this.pos     = lo
      }
      if (this.stopPrev <= 0 && 0 < pVal) this.running = false
      this.startPrev = sVal
      this.stopPrev  = pVal

      // Advance the playhead only while running
      if (this.running) {
        if (ext) this.pos = lo + (((phase[0][s] % 1) + 1) % 1) * Math.max(0, span)
        else if (span <= 0) this.pos = lo
        else {
          this.pos += ctx.bps[s]
          if (this.pos < lo) this.pos = lo
          else while (hi <= this.pos) this.pos -= span
        }
      }

      for (let v = 0; v < nv; v++) {
        const slot = this.slots[v]
        const on   = this.running && slot ? this.activeAt(slot, this.pos) : null
        const hold = this.hold[v]

        if (on) {
          hold.freq  = on.freq
          hold.note  = on.note
          hold.vel   = on.vel
          playing[v] = true
        }

        gate[v][s] = on ? 1 : 0
        freq[v][s] = hold.freq
        note[v][s] = hold.note
        vel[v][s]  = hold.vel
      }
    }

    this.updateVoices(ctx, nv, playing)
    this.preview(outputs, ctx, nv, playing)
  }


  // Live key-audition, triggered like a MIDI key via onNote() (not a port)
  onNote(v) {this.previewReq = v}


  // Audition a held note (from the UI key column) on a spare voice
  preview(outputs, ctx, nv, playing) {
    const pv = this.previewReq

    if (pv < 0) return this.previewNote = -1

    if (this.previewNote < 0) this.previewVo = this.spareVoice(nv, playing)
    this.previewNote = pv

    const v = this.previewVo
    outputs.gate[v].fill(1)
    outputs.freq[v].fill(this.noteFreq(pv))
    outputs.note[v].fill(pv)
    outputs.vel[v].fill(0.8)
    ctx.voices[v].state = ACTIVE
    ctx.voices[v].live  = true
  }


  spareVoice(nv, playing) {
    for (let v = nv - 1; 0 <= v; v--) if (!playing[v]) return v
    return nv - 1
  }


  // Mark voices active while sounding; hold through release (grace) as long as
  // a downstream component keeps them live, then idle.
  updateVoices(ctx, nv, playing) {
    for (let v = 0; v < nv; v++) {
      const voice = ctx.voices[v]

      if (playing[v]) voice.state = ACTIVE
      else if (!(voice.state == ACTIVE && voice.live) && !voice.keep)
        voice.state = IDLE

      voice.live = playing[v]
    }
  }
}
