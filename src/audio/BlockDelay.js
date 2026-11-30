// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One block of delay, declared.  Put one in a feedback loop and the loop is cut
// THERE, at a point the patch can see, instead of wherever the plan compiler's
// walk happened to come back on itself.
//
// A cycle has to be cut somewhere or the compiler cannot order it at all, and
// until this existed the cut was implicit: `BufferEngine.compile` marks a
// component visited on the way in, so the edge that closed a loop simply read
// the previous block's buffer (see compile).  That works, but WHICH edge pays
// for it falls out of the depth-first order -- so an FM matrix wiring every
// operator to every other had ten of its sixteen links a block late, chosen by
// nothing the patch said, and an unrelated edit elsewhere could move them.
//
// There is no internal store here and there is deliberately none: the OUTPUT
// BUFFER is the delay.  The step runs at the front of the block, before
// anything has written this round, so the input still holds last block's
// samples and copying them out is the whole operation.  That is also what makes
// the delay exactly one block no matter where the reader and the writer sit --
// a store read after the producer would hand a reader upstream of it two blocks
// instead of one, which is the ambiguity this component exists to remove.
//
// A block is 128 samples, 2.67ms at 48k.  That is a long time in a feedback
// loop -- most of a cycle at a few hundred Hz -- so this makes a loop
// PREDICTABLE, not short.  Anything wanting sample-accurate feedback has to
// close the loop inside one component.

// A channel of one side: an audio buffer holds a channel pair, anything
// narrower is one buffer read into every channel (see audio/Math.js).
const chan = (buf, ch) => Array.isArray(buf) ? buf[ch] : buf


export default class BlockDelay {
  static get config() {
    return {
      // What the compiler cuts on.  Read from the config rather than the class
      // name so nothing downstream has to know what this component is called.
      blockDelay: true,

      // Whatever it is handed: a delay has no opinion about what it carries,
      // and a scalar, a signal and a stereo pair are all one block late the
      // same way (see portType).
      //
      // `bypass` is what makes DISABLING it mean what it should.  Switched off,
      // the signal goes straight through and the compiler stops cutting here as
      // well (see BufferEngine.compile) -- so the loop closes exactly as it
      // would if the component were not in the patch, implicit break and all.
      // A delay that kept cutting while switched off would be the one component
      // whose disable button did not take it out of the network.
      inputs:  {signal: {type: 'auto', bypass: 'signal'}},
      outputs: {signal: {type: 'auto', from: ['signal']}},

}
  }


  process(inputs, outputs, ctx) {
    const src = inputs.signal
    const dst = outputs.signal
    const chs = Array.isArray(dst[0]) ? _CHS_ : 1
    const one = typeof dst[0] == 'number'

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      // A scalar is one number a block, so the delay is that number
      if (one) {dst[vo] = src[vo]; continue}

      for (let ch = 0; ch < chs; ch++) {
        const out = chan(dst[vo], ch)
        const src1 = chan(src[vo], ch)

        // A scalar into a wider port is the same value all block
        if (typeof src1 == 'number') {out.fill(src1); continue}
        out.set(src1)
      }
    }
  }
}
