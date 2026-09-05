// Poly->mono collapse node.  Sums the active voices of its input into voice 0
// so everything downstream runs mono (the shared effect tail runs once, not
// per-voice).  Tainted into the source's voice domain but marked `collapse`,
// so analyzeDomains treats it as a taint sink and downstream reverts to the
// global pool, reading voice 0 via the existing cross-pool (srcMono) broadcast.
//
// The port carries whatever it is wired to (see portType): folding the voices
// of a control signal is the same operation, and there is no reason to make it
// audio to do it.

// One channel of the port: an audio buffer holds a channel pair, and anything
// narrower is one buffer read as it stands.
const chan = (buf, ch) => Array.isArray(buf) ? buf[ch] : buf


export default class VoiceSum {
  static get config() {
    return {
      name:     'Voice Sum',
      cat:      'voice',
      collapse: true,
      width:    1,
      height:   1,

      inputs: {
        audio: {type: 'auto', bypass: 'audio'},
        gain:  {type: 'scalar', default: 1, min: 0, max: 2},
        // Structural: it decides which domain the output belongs to, so it is
        // a face value and re-analyzes the graph rather than being wired.
        mode: {
          type: 'enum', port: false, structural: true,
          choices: ['all', 'stack'], default: 'all',
        },
      },
      outputs: {audio: {type: 'auto', from: 'audio'}},
      ui: [
        {ui: 'knob', input: 'gain', l: 0, t: 0, w: 1, h: 0.6},
        {ui: 'select', input: 'mode', l: 0, b: 0.1, w: 1, h: 0.25,
          labels: {all: 'All', stack: 'Stack'}},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    // `all` folds every voice onto voice 0, which is where a mono domain reads.
    // `stack` folds each stack group onto the first voice OF that group, which
    // is where the level above reads (see VoicePool.voiceMap).
    const stack = inputs.mode == 'stack' && 1 < ctx.stack ? ctx.stack : 0
    const n     = stack || ctx.voices.length

    // Equal-power compensation for the stack, and for the stack alone: its
    // copies are one note sounded `stack` times, always all at once, so the
    // level would otherwise track a structural count.  Separate NOTES are left
    // raw -- this is a mixer bus, and dividing by what is held would pump as
    // the chord changes.  `stackAll` because `all` collapses every stack level
    // in one go and a chain of them multiplies.  Identical copies still sum
    // coherently and come out sqrt(n) hot; a stack with no Voice Spread across
    // it is level and nothing else anyway (the same trade Wavetable's unison
    // makes).
    const g = inputs.gain[0] / Math.sqrt(stack || ctx.stackAll)

    // The shape is read off the buffers, since the ports take it from whatever
    // they were wired to (see AutoBuffer).
    const dst = outputs.audio
    const one = typeof dst[0] == 'number'
    const chs = Array.isArray(dst[0]) ? _CHS_ : 1

    for (let base = 0; base < ctx.voices.length; base += n) {
      const end = Math.min(base + n, ctx.voices.length)

      if (one) {
        let sum = 0

        for (let vo = base; vo < end; vo++)
          if (ctx.voices[vo].active) sum += inputs.audio[vo] * g

        dst[base] = sum
        continue
      }

      for (let ch = 0; ch < chs; ch++) {
        const out = chan(dst[base], ch)
        out.fill(0)

        for (let vo = base; vo < end; vo++) {
          if (!ctx.voices[vo].active) continue
          const input = chan(inputs.audio[vo], ch)

          for (let s = 0; s < _BLOCK_; s++) out[s] += input[s] * g
        }
      }
    }
  }
}
