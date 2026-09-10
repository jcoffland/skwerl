import {curve, posOf} from '../engine/portCurve.js'

// A compound's face port, as a component.
//
// A face port used to BE the leaf port behind it: the hoist published the
// leaf's own config object, so its internal modulation showed on the face and
// could be edited there, and an external wire resolved onto the leaf port --
// where one source per port meant it displaced whatever the compound had wired
// inside itself.  Attaching an automation to a preset's knob silently took its
// own modulation off.
//
// So the face port is its own port, and this is where it lives.  Outside a
// compound a face knob is a plain knob whose value may change by some
// mechanism the outside cannot see; inside, the leaf goes on being modulated
// as its author wired it, from wherever that knob now sits.
//
//   external x faceMod -> HERE -> leaf base -> internal x leafMod -> heard
//
// Its input mirrors whatever leaf port it stands for -- the same range, curve
// and format, so the knob travels as it always did and a stored value still
// means what it meant.  `data.spec` is that mirror and `specPort` is what tells
// buildConfig to apply it (see engine/strips.js).
//
// The output is the port's POSITION, 0..1 along that travel, because that is
// what a base is (see AudioComponent.connectBase): the leaf adds its own
// modulation to it in the same space, and a base in units would have to be run
// back through the curve every sample at the far end instead of here.
//
// Which travel, though, is two questions.  The face may NARROW the port it
// stands for -- one decade of a knob that sweeps four -- and then the knob's
// own travel is not the leaf's: `data.spec` is what the value arrives in and
// `data.base` is what a position at the far end means.  Equal until something
// narrows, and this is the one place that difference is resolved.
export default class PortProxy {
  static get config() {
    return {
      // Not a component anyone places: the worker makes one when a face port
      // needs a port in front of it, and takes it away again (see
      // AudioGraph._proxyFace).  It has no face, no category and nothing to
      // set, so it has no business in the palette or the replace menu (see
      // ComponentRegistry.placeableTypes).
      internal: true,

      // NOT voiceless.  A knob is one position, but what MODULATES it need not
      // be: an envelope wired to a face knob is per voice, and a voiceless
      // port read one voice of it and left the rest unwritten -- a filter
      // sitting at the bottom of its range on every voice but the first.  The
      // domain analysis sizes this from whatever drives it, which for the
      // common case -- a knob nobody has wired -- is one voice anyway (see
      // engine/VoiceDomains.js).
      specPort:  'in',

      // A SIGNAL, whatever the port it mirrors is: this has to read its own
      // port per sample to turn a position into one, and a scalar port is a
      // single number a block.  `data.spec` brings the travel, not the type
      // (see AudioGraph.SPEC).
      inputs:  {in:  {type: 'signal'}},
      outputs: {out: {type: 'signal'}},

      data: {spec: null, base: null},
    }
  }


  // The curve a base is a position along is the LEAF's, not this port's: the
  // value arriving has already been placed on the face's travel by the port
  // itself, and the far end reads the position on its own (see
  // engine/portCurve.js).  Its own port where the face narrowed nothing, which
  // is the same curve either way.
  onEdit(config) {this.curve = curve(config.data.base ?? config.inputs.in)}


  process(inputs, outputs, ctx) {
    const c = this.curve

    // As constant as what it passes.  A knob that is not moving is one value
    // for the block, and whatever reads this port is entitled to hoist its work
    // out of the sample loop on that (see BufferEngine._transfer).  Without it
    // every face knob became a MOVING control: a filter that smooths a moving
    // cutoff ramps it from below, and on a percussive hit that is level -- a
    // cowbell came out 9.6 dB down.
    outputs.out.constant = inputs.in.constant === true

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const src = inputs.in[vo]
      const dst = outputs.out[vo]

      // A knob nothing is modulating is one number for the block, and the
      // position of one number is one position: worth the check, since this
      // is the common case and the geometric curve costs a log per sample.
      if (inputs.in.constant === true) dst.fill(posOf(c, src[0]))
      else for (let i = 0; i < _BLOCK_; i++) dst[i] = posOf(c, src[i])
    }
  }
}
