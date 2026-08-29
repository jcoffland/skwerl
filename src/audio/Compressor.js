import Follower  from '../algo/Follower.js'
import DelayLine from '../algo/DelayLine.js'
import {dbToLevel, levelToDB, smooth} from '../algo/util.js'


const getMidSide = (ch, input, s) => {
  const s0 = input[ch][s]
  const s1 = input[ch ^ 1][s]
  return (s1 + ((ch & 1) ? -s0 : s0)) * 0.5
}


export default class Compressor {
  constructor(ctx) {
    // State: [reduction, thresh, ratio, knee, inLevel, outLevel]
    this.state = new Float32Array(10)
    this.bytes = new Uint8Array(this.state.buffer)
    this.look  = 0

    this.voices = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = new Array(2)

      for (let ch = 0; ch < _CHS_; ch++)
        this.voices[vo][ch] = {
          env:      0,
          rms:      0,
          follow:   new Follower(),
          delay:    new DelayLine(4096),
          last:     0,
          gr:       1,
          inLevel:  0,
          outLevel: 0,
        }
    }


    this.rmsC = 1.0 - Math.exp(-2.0 * Math.PI * 33 / ctx.rate)
  }


  static get config() {
    return {
      cat: 'fx', width: 3, height: 3,
      inputs: {
        audio:   {type: 'audio', bypass: 'audio'},
        side:    {type: 'audio'},
        thresh:  {type: 'signal', min: -60, max: 0, default: -20, format: 'db'},
        ratio:   {type: 'signal', min: 1, max: 20, default: 4},
        attack:  {
          type: 'signal',
          scale: 'log',
          min: 0.0001, max: 0.5, default: 0.01,
          format: 'duration',
        },
        hold: {
          type: 'signal',
          min: 0, max: 0.5, default: 0,
          format: 'duration',
        },
        release: {
          type: 'signal',
          scale: 'log',
          min: 0.001, max: 5, default: 0.1,
          format: 'duration',
        },
        knee: {
          type: 'signal',
          min: 0, max: 24, default: 6,
          format: 'db',
        },
        look: {
          type: 'signal',
          min: 0, max: 0.01, default: 0,
          format: 'duration',
        },
        makeup: {
          type: 'signal',
          min: 0, max: 24, default: 0,
          format: 'db',
        },
        mix: {
          type: 'signal',
          min: 0, max: 1, default: 1.0
        },
        midSide:  {type: 'scalar', default: 0},
        link:     {type: 'scalar', default: 1},
        feedback: {type: 'scalar'},
        auto:     {type: 'scalar'}
      },

      state: {vis: {}},
      outputs: {audio: {type: 'audio'}},

      ui: [
        {ui: 'compressor', state: 'vis', l: 0, t: 0, w: 2.25, h: 1.25},
        {
          input:  'thresh',
          ui:     'knob',
          l: 0, t: 1.5, w: 0.75, h: 0.75
        },
        {
          input:  'ratio',
          ui:     'knob',
          l: 0.75, t: 1.5, w: 0.75, h: 0.75
        },
        {
          input:  'knee',
          ui:     'knob',
          l: 1.5, t: 1.5, w: 0.75, h: 0.75
        },

        {
          input:  'makeup',
          ui:     'knob',
          l: 2.25, t: 0, w: 0.6, h: 0.75, w: 0.75,
        },
        {
          input:  'mix',
          ui:     'knob',
          l: 2.25, t: 0.75, h: 0.75, w: 0.75
        },

        {
          input:  'midSide',
          ui:     'button',
          icon:   'stereo',
          title:  'Compress mid & side bands separately',
          l: 0.1, t: 1.25, w: 0.5, h: 0.25
        },
        {
          input:  'link',
          ui:     'button',
          icon:   'link',
          title:  'Compress both L/R or M/S channels the same',
          l: 0.6, t: 1.25, w: 0.5, h: 0.25
        },
        {
          input:  'feedback',
          ui:     'button',
          icon:   'undo',
          title:  'Use lookahead feedback',
          l: 1, t: 1.25, w: 0.5, h: 0.25
        },
        {
          input:  'auto',
          ui:     'button',
          label:  'AutoR',
          title:  'Automatically adjust the release timing',
          l: 1.6, t: 1.25, w: 0.5, h: 0.25
        },

        {
          input:  'attack',
          ui:     'knob',
          l: 0, t: 2.25, w: 0.75, h: 0.75
        },
        {
          input:  'hold',
          ui:     'knob',
          l: 0.75, t: 2.25, w: 0.75, h: 0.75
        },
        {
          input:  'release',
          ui:     'knob',
          l: 1.5, t: 2.25, w: 0.75, h: 0.75
        },
        {
          input:  'look',
          ui:     'knob',
          label:  'Lookahead',
          title:  'Lookahead buffer',
          l: 2.25, t: 1.875, w: 0.75, h: 0.75
        },
      ]
    }
  }


  update(config, ctx) {
    const voice   = this.voices[ctx.lastVoice]
    this.state[0] = this.link
    this.state[1] = voice[0].gr
    this.state[2] = voice[1].gr
    this.state[3] = this.thresh
    this.state[4] = this.ratio
    this.state[5] = this.knee
    this.state[6] = levelToDB(voice[0].inLevel)
    this.state[7] = levelToDB(voice[1].inLevel)
    this.state[8] = levelToDB(voice[0].outLevel)
    this.state[9] = levelToDB(voice[1].outLevel)

    ctx.update(config.state.vis._index, this.bytes)
  }


  computeGain(env, thresh, ratio, knee) {
    const inDb = levelToDB(env)
    const hkn  = knee * 0.5

    if (0 < knee && thresh - hkn < inDb && inDb < thresh + hkn) {
      const t = (inDb - thresh + hkn) / knee
      return (((1 / ratio - 1) * knee * t * t) * 0.5)
    }

    if (thresh < inDb) return (thresh - inDb) * (1 - 1 / ratio)

    return 0
  }


  mixChannel(state, mix) {
    const dry = state.dry
    const wet = dry * state.level
    const out = dry + mix * (wet - dry)

    // Track levels & feedback
    state.inLevel  = Math.max(state.inLevel,  Math.abs(dry))
    state.outLevel = Math.max(state.outLevel, Math.abs(out))
    state.last     = wet

    return out
  }


  process(inputs, outputs, ctx) {
    const external = inputs.side.connected

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice   = this.voices[vo]
      const ms      = 0 < inputs.midSide[vo]
      const fb      = 0 < inputs.feedback[vo]
      const auto    = 0 < inputs.auto[vo]
      const link    = 0 < inputs.link[vo]
      const input   = inputs.audio[vo]
      const output  = outputs.audio[vo]
      const side    = inputs.side[vo]
      const release = inputs.release[vo]
      const attack  = inputs.attack[vo]
      const hold    = inputs.hold[vo]
      const thresh  = inputs.thresh[vo]
      const look    = inputs.look[vo]
      const knee    = inputs.knee[vo]
      const ratio   = inputs.ratio[vo]
      const makeup  = inputs.makeup[vo]
      const mix     = inputs.mix[vo]

      if (vo == ctx.lastVoice) {
        this.link   = link
        this.thresh = thresh[0]
        this.ratio  = ratio[0]
        this.knee   = knee[0]
      }

      for (let ch = 0; ch < _CHS_; ch++)
        voice[ch].inLevel = voice[ch].outLevel = 0

      for (let s = 0; s < _BLOCK_; s++) {
        this.look = smooth(this.look, (look[s] * ctx.rate) | 0)

        for (let ch = 0; ch < _CHS_; ch++) {
          let state = voice[ch]

          // Mid/side encode dry input
          const sample = ms ? getMidSide(ch, input, s) : input[ch][s]
          const dry    = state.delay.process(sample, this.look)
          state.dry    = dry

          // Detection channel
          // The sidechain is NOT delayed by `look`: delaying it with the audio
          // aligns the detector with what it is meant to be reading ahead of,
          // which is lookahead that does nothing at every setting
          let det
          if (external) det = ms ? getMidSide(ch, side, s) : side[ch][s]
          else det = fb ? state.last : sample
          state.det = det

          // (Un)linked?
          if (link && !(ch & 1)) continue
          const firstCh = voice[ch ^ 1]

          // Envelope
          let aHz = 1 / attack[s]
          let rHz = 1 / release[s]
          // One detector drives both channels: the mono sum, which under
          // mid/side the mid already is -- averaging mid with side is the
          // left channel alone, and the right one never reaches the detector
          let envSamp = link ? (ms ? firstCh.det : (det + firstCh.det) * 0.5)
            : det
          if (auto) { // Auto release
            state.rms += this.rmsC * (envSamp * envSamp - state.rms)
            const rms = Math.abs(envSamp) / (Math.sqrt(state.rms) + 1e-6)
            rHz *= Math.max(0.5, Math.min(2, rms * 0.2))
          }

          state.env = state.follow.step(
            envSamp, aHz, rHz, hold[s], ctx.rate, thresh[s])

          // Gain
          const env   = state.env
          const gr    = this.computeGain(env, thresh[s], ratio[s], knee[s])
          state.gr    = gr + makeup[s]
          state.level = dbToLevel(state.gr)

          // Mix
          output[ch][s] = this.mixChannel(state, mix[s])

          if (link) {
            firstCh.env   = state.env
            firstCh.gr    = state.gr
            firstCh.level = state.level
            output[ch ^ 1][s] = this.mixChannel(firstCh, mix[s])
          }
        }

        // Mid/side decode
        if (ms) {
          const xM = output[0][s]
          const xS = output[1][s]
          output[0][s] = (xM + xS)
          output[1][s] = (xM - xS)
        }
      }
    }
  }
}
