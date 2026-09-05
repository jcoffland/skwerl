// One voice of its input, on voice 0, and silence otherwise.
//
// A COLLAPSE, not a solo: what follows runs once rather than once per note,
// which is what listening to a single voice is for -- a scope on one note, a
// tail taken from one note.  It used to leave the domain as wide as it was and
// silence the other voices in place, which meant everything downstream still
// ran N times to carry one voice's worth of signal.
//
// Disabled it is a WIRE, not a silence: `bypass` hands its input straight to
// its output, and the engine leaves the domain as wide as it arrived (a
// component doing no DSP must not shape the domains either -- see the `shapes`
// flag in VoiceDomains and `collapses` in BufferEngine._backStep).  So
// switching one off gives back every voice, untouched.
//
// Every block writes voice 0, whether or not there is anything to put there.
// Skipping the write on an inactive voice leaves the LAST block that voice
// produced sitting in the buffer, and the engine plays it again for as long as
// nothing overwrites it: a fragment of the note that has already ended, looping
// at the block rate, long after the voice went off.
//
// The port carries whatever it is wired to (see portType): taking one voice of
// a control signal is the same operation, and there is no reason to make it
// audio to do it.

// One channel of the port: an audio buffer holds a channel pair, and anything
// narrower is one buffer read as it stands.
const chan = (buf, ch) => Array.isArray(buf) ? buf[ch] : buf


export default class VoiceSelect {
  static get config() {
    return {
      name:     'Voice Select',
      cat:      'voice',
      collapse: true,
      width:    1,
      height:   1,
      inputs:  {
        audio: {type: 'auto', bypass: 'audio'},
        voice: {type: 'scalar', default: 0, min: 0, max: 32, step: 1,
          format: 'uint'},
      },
      outputs: {audio: {type: 'auto', from: 'audio'}},
      ui: [{ui: 'knob', input: 'voice'}]
    }
  }


  // The shape is read off the buffer, since the port takes it from whatever it
  // was wired to (see AutoBuffer).
  process(inputs, outputs, ctx) {
    const n     = ctx.voices.length
    const voice = ((Math.round(inputs.voice[0]) % n) + n) % n
    const live  = ctx.voices[voice]?.active
    const src   = inputs.audio[voice]
    const out   = outputs.audio[0]

    if (typeof out == 'number') {
      outputs.audio[0] = live ? src : 0
      return
    }

    const chs = Array.isArray(out) ? _CHS_ : 1

    for (let ch = 0; ch < chs; ch++) {
      const dst = chan(out, ch)

      if (live) dst.set(chan(src, ch))
      else dst.fill(0)
    }
  }
}
