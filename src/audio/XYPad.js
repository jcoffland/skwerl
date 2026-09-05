// Two related values on one surface, and the press that reaches them.
//
// The surface itself is ui/XYPad.vue, which is a CONTROL over two ports rather
// than a view of anything -- it is already what a compound's face uses to drive
// a pair of inner inputs (a vowel against a register).  This is that same
// control given a component of its own, so a patch can have one without a
// compound to hang it on, and so the press can be an output.
//
// The press is the reason this exists rather than two Value Knobs.  A pad you
// lean on is a gesture: it says where AND when, and the `gate` is the when --
// the same momentary contract as Momentary (see ui/ButtonCtrl.vue, `hold`),
// sent straight to the worker and never persisted, so a performance leaves
// nothing behind in the undo history.
//
// `bipolar` says what the surface SPANS: an axis reads 0..1 with it off and
// -1..1 with it on.  It is a range and not a mapping -- the value under the
// pointer is what leaves the port, in both modes -- so an axis is read the same
// way whichever it is, and what changes is only how far down the surface goes.
export default class XYPad {
  static get config() {
    return {
      name:   'XY Pad',
      cat:    'utility',
      width:  2,
      height: 2,

      // Both axes are declared over the WIDER of the two ranges, because a
      // port declares what may arrive on it and `bipolar` is a statement about
      // the pad's travel, not about the wire.  What the pad itself may reach is
      // narrowed from this per axis (see ui/XYPad.vue, `axisSpec`), which is
      // the ordinary element narrowing arrived at from a value.
      inputs: {
        x:       {type: 'scalar', min: -1, max: 1, default: 0},
        y:       {type: 'scalar', min: -1, max: 1, default: 0},
        gate:    {type: 'scalar', min: 0, max: 1, default: 0},
        bipolar: {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {x: {}, y: {}, gate: {}},

      ui: [
        // `bipolar` and `gate` are named on the ELEMENT rather than looked for
        // by the view: the same surface is a face control over two ports that
        // have neither, and a view that went hunting for siblings by name
        // would find whatever a compound happened to call them.
        {ui: 'xypad', input: 'x', more: [{input: 'y'}],
          bipolar: 'bipolar', gate: 'gate',
          l: 0.03, t: 0.03, w: 1.94, h: 1.53},

        {input: 'bipolar', ui: 'button', icon: 'Bipolar',
          l: 0.03, t: 1.6, w: 0.44, h: 0.37},
      ],
    }
  }


  // EVERY voice, active or not.  The engine never clears an output buffer, so a
  // slot skipped here keeps whatever the pad last put in it -- and a voice that
  // comes back for a new note would then read a gate that was raised for some
  // other note, minutes ago.  There is nothing per-voice to compute anyway: a
  // pad is one position, and every voice reads the same one.
  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      // A FLOOR at zero, and nothing else.  `bipolar` says only whether the
      // surface reaches below it, so that is the whole of what there is to
      // apply here: an axis left negative by a bipolar session, or driven
      // there by a wire, does not leave a unipolar pad negative.
      //
      // No ceiling and no floor of its own, because the port already has both
      // -- a value set on it is clamped when it lands and a wired one by the
      // raw scaler (see BufferEngine._buildScaler).  Clamping to a range of
      // this component's own was the bug: an axis narrowed to something real,
      // a MIDI note over an octave, came out pinned at 1.
      const lo = 0.5 < inputs.bipolar[vo] ? -Infinity : 0

      outputs.x[vo].fill(Math.max(lo, inputs.x[vo]))
      outputs.y[vo].fill(Math.max(lo, inputs.y[vo]))
      outputs.gate[vo].fill(inputs.gate[vo])
    }
  }
}
