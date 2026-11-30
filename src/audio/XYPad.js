// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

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
// There was a `bipolar` port here, switching the surface between 0..1 and
// -1..1, and a floor at zero applied below to enforce it.  Both are gone: it
// existed so a pad could be aimed one way or both ways at a knob it could not
// see, and a pad can see now -- it reads the range of the port its output lands
// on (see ui/portDests.js, docs/Port_Metadata.md).  Which way a signal takes a
// destination is where that destination's base and depth sit, and the pad shows
// that span rather than guessing at it.
export default class XYPad {
  static get config() {
    return {
      // The axes span the full signal range, and what a wire may deliver is the
      // port's business either way: a value set on one is clamped when it lands
      // and a wired one by the raw scaler (see BufferEngine._buildScaler).
      inputs: {
        x:    {type: 'scalar', min: -1, max: 1, default: 0},
        y:    {type: 'scalar', min: -1, max: 1, default: 0},
        gate: {type: 'scalar', min: 0, max: 1, default: 0, note: 'gate'},
      },

      // The press is a gate, so it may start an instrument on its own
      outputs: {x: {}, y: {}, gate: {note: 'gate'}},

    }
  }


  // EVERY voice, active or not.  The engine never clears an output buffer, so a
  // slot skipped here keeps whatever the pad last put in it -- and a voice that
  // comes back for a new note would then read a gate that was raised for some
  // other note, minutes ago.
  //
  // And every voice SEPARATELY.  One mouse moves the surface, so the gesture is
  // one position -- but an axis is a port, and a port takes a wire: modulate it
  // from something per voice and each voice's axis is its own.  Reading voice 0
  // and copying it would be the collapse this component has no business making;
  // the width it runs at is decided by whatever drives it, like anything else
  // (see engine/VoiceDomains.js).
  // Nothing is clamped or mapped on the way through: what is under the pointer
  // is what leaves the port.  Clamping to a range of this component's own was
  // the bug the floor replaced -- an axis narrowed to something real, a MIDI
  // note over an octave, came out pinned at 1.
  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      outputs.x[vo].fill(inputs.x[vo])
      outputs.y[vo].fill(inputs.y[vo])
      outputs.gate[vo].fill(inputs.gate[vo])
    }
  }
}
