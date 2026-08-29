import DeClicker, {workspace} from '../algo/DeClicker.js'
import VoiceValues from '../engine/VoiceValues.js'

const FILL = 0.0007   // shortest repair worth making, seconds; see flag()

// Removes clicks and pops from audio: an AR model of the signal flags the
// samples it cannot predict and interpolates over them (see algo/DeClicker.js).
// For impulsive damage -- crackle, a dropout, a bad edit -- not for a low
// thump, which is a filter's job, and not for damage the source has not got:
// pops the patch makes itself (a stepped parameter, a voice stolen mid-note)
// are fixed where they are made, not here.
//
// `thresh` is the one to reach for when clicks get through: it is how far above
// the LOCAL prediction-error floor a spike has to stand, so it means the same
// thing in a quiet passage and a loud one.
//
// It is NOT monotonic, which is worth knowing before turning it down.  Measured
// across five kinds of material (test/declick.js), 18 catches the most on four
// of them AND leaves clean audio bit-identical at any width; below that the
// catch rate falls rather than rises, because a lower floor inflates the
// measured extent of every click until the width cap declines it.  The
// exception is percussive material, where 9-12 catches half again as much for
// no measurable harm.  Above 24 it goes deaf.
//
// `width` is the other question, and it is not "how big are the clicks" but how
// much this is allowed to destroy.  Nothing local tells a 100ms scratch from a
// 100ms cymbal crash, so the cap is where that decision gets made: at the
// default a transient runs past it and is passed untouched, and opened up to
// 10 or 100ms wide damage is repaired -- with a percussive hit counting as
// damage too.  Measured, a 100ms scratch 11dB above the music drops 30dB with
// no step the music does not already make, and its own attack survives at the
// default.
//
// Past FILL it is also the MINIMUM repair, and that is what takes out a pop as
// opposed to a click.  A pop is a resonance struck once and left to ring; only
// its onset is unpredictable, and no local statistic recovers how long the ring
// runs -- see the note in flag().  So loud damage is filled to FILL whatever
// its onset measured, which is worth 16dB of the sharpness that makes a 1ms pop
// audible, and quiet damage is not, because a wide guess at the music costs
// more than it saves.  A click asks nothing of this; a pop needs it opened.
//
// Width also sets the LATENCY, which is why it is worth leaving low: filling
// damage means having seen past it, so the delay is the width plus about 100
// samples.  2.2ms at the default, 122ms at the top.  Turning the knob moves the
// delay, and the seam is crossfaded rather than jumped.
//
// `removed` carries what was taken out: audition that while turning `thresh`
// down, and the moment music starts appearing in it is one notch too far.
export default class DeClick {
  constructor(ctx) {
    const work  = workspace()          // one, shared by every channel
    this.chans  = new Array(ctx.voices.length)
    this.hit    = new Uint8Array(ctx.voices.length)
    this.lit    = new VoiceValues(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.chans[vo] = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++)
        this.chans[vo][ch] = new DeClicker(work)
    }
  }


  static get config() {
    return {
      name:   'De-Click',
      cat:    'fx',
      width:  2,
      height: 1,

      inputs: {
        audio:  {type: 'audio', bypass: 'audio'},
        thresh: {
          type:    'scalar',
          min:     0,
          max:     40,
          default: 18,
          format:  'db',
        },
        width: {
          type:    'scalar',
          scale:   'log',
          min:     0.00005,
          max:     0.1,
          default: 0.00015,
          format:  'millis',
        },
      },

      outputs: {
        audio:   {type: 'audio'},
        removed: {type: 'audio'},   // what was taken out, to audition
        gate:    {type: 'signal'},  // high while a repair is playing
      },

      state: {lit: {}},

      ui: [
        {input: 'thresh', ui: 'knob', label: 'Thresh',
          l: 0, t: 0, w: 0.7, h: 1},
        {input: 'width', ui: 'knob', label: 'Width',
          l: 0.7, t: 0, w: 0.7, h: 1},
        {ui: 'led', state: 'lit', index: 1, title: 'Repairing',
          l: 1.55, t: 0.35, w: 0.3, h: 0.3},
      ],
    }
  }


  update(config, ctx) {
    this.lit.update(config, ctx, 'lit', vo => this.hit[vo])
    this.hit.fill(0)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const chans = this.chans[vo]
      const audio = inputs.audio[vo]
      const wid   = Math.round(inputs.width[vo] * ctx.rate)
      const fill  = Math.round(FILL * ctx.rate)
      let hit = 0

      for (const dc of chans) dc.set(inputs.thresh[vo], wid, fill)

      for (let s = 0; s < _BLOCK_; s++) {
        let fix = 0

        for (let ch = 0; ch < _CHS_; ch++) {
          const dc  = chans[ch]
          const out = dc.process(audio[ch][s])

          outputs.audio[vo][ch][s]   = out
          outputs.removed[vo][ch][s] = dc.dry - out
          if (dc.fixing) fix = 1
        }

        outputs.gate[vo][s] = fix
        hit |= fix
      }

      this.hit[vo] |= hit
    }
  }
}
