import {sampleCurve} from '../algo/CurveShape.js'
import VoiceValues   from '../engine/VoiceValues.js'
import Choke         from '../algo/Choke.js'
import {docPoints} from '../engine/frameDoc.js'
import {beatsFor} from '../engine/MusicalTime.js'
import PlayHead, {playInput, runsOnce} from '../algo/PlayHead.js'


// Editable repeating function / envelope.  The shape lives in config.data.frames
// (persisted, edited via the `edit` command); timing derives from the beat clock
// (a connected `phase` input, else ctx.groove) scaled by the `mode` time base and
// the `time` rate-multiplier knob, or from absolute time -- a frequency in 'Hz'
// mode, a duration in 'Sec'.  `mute` chokes a cycle already sounding.
// Each voice keeps its own play head (see PlayHead), started by `gate` and run
// out by `play`; an unwired gate falls back to the voice's own, so a Curve used
// as a per-voice envelope needs nothing patched.  The finite modes hold the
// voice live until the cycle completes.
export default class Curve {
  constructor(ctx) {
    const nv = ctx.voices.length
    this.heads     = Array.from({length: nv}, () => new PlayHead)
    this.clock     = new Float64Array(nv)   // beats, from a wired phase input
    this.phasePrev = new Float32Array(nv)   // last clock phase, per voice
    this.wasActive = new Array(nv).fill(false)
    this.shown     = new VoiceValues(nv)    // the progress lines
    this.points    = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]
    this.measure   = ''                     // clock the heads are running on
    this.rebase    = new Uint8Array(nv)     // ...heads still to be moved to it
    this.choke     = new Choke(nv)
  }


  static get config() {
    return {
      name:   'Curve',
      cat:    'envelope',
      width:  3,
      height: 2,
      resize: {minX: 3, minY: 1, maxX: 20, maxY: 6},

      inputs: {
        audio:   {type: 'audio', bypass: 'audio'},
        gate: {type: 'signal'},
        mute:    {type: 'signal'},
        phase:   {type: 'signal'},
        timebase: {
          // 'Hz' = absolute frequency; 'Sec' = absolute duration; 'Song' = one
          // cycle spans the whole song
          type:    'enum',
          choices: ['<divisions>', 'Hz', 'Sec', 'Song'],
          default: '1/4',
        },
        rate: {
          type:    'signal',
          scale:   'ratio',
          label:   'Rate',
          min:     0.01,
          max:     100,
          default: 1,
          rest:    1,     // a multiplier rests at unity, not at its floor
          format:  'float',
        },
        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        play:    playInput('loop'),
      },

      outputs: {
        audio: {type: 'audio'},
        env:   {type: 'signal'},
      },

      state: {curve: {}},

      // Persistent state, edited via the `edit` command.  `frames` is the shape,
      // as the one-frame document every curve in the app is (see
      // engine/frameDoc.js); logTime/snap/gridDiv are UI-only editor prefs that
      // ride along so they survive close + reload.
      //
      // The polyline the DSP reads is NOT here.  It is a render of frame 0 and
      // nothing else, so storing it would be storing the same shape twice -- and
      // two stored shapes drift (see onEdit and engine/frameDoc.docPoints).
      data: {
        frames:  [{kind: 'spline', points: [{t: 0, v: 0}, {t: 1, v: 1}]}],
        logTime: false,
        snap:    true,
        gridDiv: 16,
      },

      ui: [
        {ui: 'curve',   media: ['curve'],  state: 'curve', hue: 'green',
          l: 0, t: 0, r: 0.75, b: 0},
        {ui: 'knob',    input: 'rate',
          r: -0.05, t: 0, w: 0.75, h: 1},
        {ui: 'select',  input: 'timebase',
          r: 0, t: 1.0, w: 0.75, h: 0.5},
        {ui: 'select',  input: 'play',
          r: 0, t: 1.5, w: 0.75, h: 0.5},
        {ui: 'button',  input: 'bipolar', label: '+/-',
          r: 0, t: 2.0, w: 0.75, h: 0.5},
      ],
    }
  }


  // Render the working shape whenever config.data changes.  Here and not in the
  // file: the document is what was authored, the polyline is what it looks like,
  // and an undo that restores the one gets the other for free.
  onEdit(config) {this.points = docPoints(config.data)}


  // Progress line: where each voice's head has got to.  Every voice runs its
  // own (started by its own gate, at its own rate), so a poly curve draws a
  // line per note rather than the lowest voice's (see VoiceValues).
  update(config, ctx) {
    this.shown.update(config, ctx, 'curve', vo => this.heads[vo].pos)
  }


  process(inputs, outputs, ctx) {
    const nv        = ctx.voices.length
    const pts       = this.points
    const timebase  = inputs.timebase
    const hz        = timebase == 'Hz'
    const sec       = timebase == 'Sec'
    const song      = timebase == 'Song'
    // What one cycle spans: the note division, or the whole song.  A song's end
    // is set in bars or in seconds and either is exact, so Song mode measures in
    // whichever the project used -- turning one into the other would need a
    // tempo held fixed for the length of the arrangement, which is not a thing
    // that can be assumed.  A song with no end has nothing to span, so a cycle
    // falls back to a whole note and the curve still runs.
    const songLen   = song ? ctx.songLength : 0
    const secs      = hz || sec || (songLen && ctx.songTimed)
    const span      = song ? (songLen || 4) : beatsFor(timebase) ?? 1
    const clockConn = inputs.phase.connected
    const gateConn  = inputs.gate.connected
    const muteConn  = inputs.mute.connected
    const bipolar   = 0.5 < inputs.bipolar[0]
    const play      = inputs.play
    const once      = runsOnce(play)

    // Which clock the heads are running on.  Changing the time base can swap it
    // for another -- beats for seconds, the song's for a wired one -- and an
    // origin in the old clock's units means nothing in the new one's, so every
    // head moves across rather than landing wherever the arithmetic puts it,
    // which is what used to restart the curve.  Flagged per voice: one that is
    // idle through the change is still on the old clock when it comes back.
    // Hz and Sec share one: both run on the audio clock and only the arithmetic
    // between them differs, so swapping is a rate change and not a new clock.
    const measure = hz || sec ? 'time' : secs ? 'song'
      : clockConn && !song ? 'clock' : 'beat'

    if (measure != this.measure) {
      this.measure = measure
      this.rebase.fill(1)
    }

    // An unwired gate is normalled per mode, as Beat Seq does it.  A loop has
    // the song to run against, so it free-runs from beat 0 -- which is what
    // keeps a long automation lane on the arrangement's own grid, whenever the
    // component happened to be built.  A finite mode has nothing of its own to
    // start it, so it falls back to the voice's gate and an envelope still
    // needs nothing patched.  The absolute-time modes are out: their clock is
    // the audio context's, whose zero is not the song's, so there is nothing
    // there to lock to.
    const free =
      !gateConn && !hz && !sec && (play == 'loop' || play == 'bounce')

    for (let vo = 0; vo < nv; vo++) {
      const head = this.heads[vo]

      // The voice's own gate stands in for an unwired one, so a voice going
      // idle is the falling edge
      if (!ctx.voices[vo].active) {
        this.wasActive[vo] = false
        if (!gateConn && !free) head.gate(0, play)
        continue
      }

      if (!this.wasActive[vo]) {
        this.wasActive[vo] = true
        this.phasePrev[vo] = clockConn ? inputs.phase[vo][0] : ctx.groove[0]
      }

      const audioIn  = inputs.audio[vo]
      const audioOut = outputs.audio[vo]
      const envOut   = outputs.env[vo]
      // A wired phase input is an arbitrary clock with no absolute position, so
      // its beats are accumulated here; ctx.beat is the song's own count
      let clock = this.clock[vo]
      let beat  = ctx.beat
      let gain  = 1                 // the choke, where the block left it

      for (let s = 0; s < _BLOCK_; s++) {
        beat += ctx.bps[s]

        // Where the head is measured from: seconds in Hz mode and in a timed
        // song, else beats -- the wired clock's if there is one, else the
        // song's.  Song mode is song-locked by definition, so a wired clock,
        // which has no absolute position at all, is not what it measures.
        let now
        if (secs) now = (song ? ctx.songTime : ctx.time) + s * ctx.invRate
        else if (clockConn && !song) {
          const ph = inputs.phase[vo][s]
          let d = ph - this.phasePrev[vo]
          if (d < -0.5) d += 1
          else if (0.5 < d) d -= 1
          this.phasePrev[vo] = ph
          now = clock += d
        } else now = beat + ctx.grooveOut[s]

        // Rate is a multiplier: 1 = the base rate, CW faster.  In Hz mode that
        // is the frequency itself, and in Sec mode it is the other way up --
        // seconds a cycle, so the knob reads as the duration it sets and a
        // decay drawn here is the same length whatever the tempo.  Otherwise
        // cycles per span -- per beat for a note division, per song for Song
        // mode, where 1 is one pass of the curve across the whole arrangement.
        const scale = Math.max(0.01, inputs.rate[vo][s])
        const rate  = hz ? scale : sec ? 1 / scale : scale / span

        // Onto the clock this block is measured in, before anything reads the
        // head against it.  One that has not started needs nothing: whatever
        // starts it below does so on the new clock.
        if (this.rebase[vo]) {
          this.rebase[vo] = 0
          head.rebase(now, rate, 1, play)
        }

        if (gateConn) head.gate(inputs.gate[vo][s], play, now, rate)
        else if (free) head.run(0, rate, now)
        else head.gate(1, play, now, rate)

        head.at(now, rate, 1, play)

        let v = sampleCurve(pts, head.pos)
        if (bipolar) v = v * 2 - 1

        // After the bipolar mapping: a mute means silence, and silence on a
        // bipolar signal is the centre rather than the bottom of the curve
        if (muteConn)
          v *= gain = this.choke.at(vo, inputs.mute[vo][s], ctx.rate)

        for (let ch = 0; ch < _CHS_; ch++)
          audioOut[ch][s] = audioIn[ch][s] * v
        envOut[s] = v
      }

      this.clock[vo] = clock

      // The finite modes hold the voice live until the cycle completes -- but
      // a choked one is silent, so holding it would keep a voice out of the
      // pool for a tail nobody can hear
      if (once && head.playing && gain) ctx.voices[vo].live = true
    }
  }
}
