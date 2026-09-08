import {PAD_AXES, PAD_CONTROLS} from '../engine/pad.js'


// One port per control, named from the standard mapping (see engine/pad.js).
// NOT strips: a strip is named by its POSITION, and a button index is a fixed
// identity -- button 3 is Y whether or not 0 to 2 are wired -- so a delete from
// the middle would renumber a face into the wrong control.
const ports = (make) =>
  Object.fromEntries(PAD_CONTROLS.map(name => [name, make(name)]))


// A USB game controller as signals: the sticks and triggers continuous, the
// buttons as gates.
//
// The Gamepad API is main-thread only and there is no event for a stick, so the
// values arrive the way a button press does -- polled beside the engine and
// sent straight to these ports by message index (see engine/CtrlMap.js,
// _drivePad).  Which means the hidden inputs below: a component cannot write
// its own outputs from outside the audio thread, and it can be TOLD what its
// inputs are.  Nothing about where a stick is standing is stored, so a project
// holding one of these saves no pad state and its undo history has nothing to
// say about a gesture.
//
// To drive a knob rather than a wire, map the control onto it instead (the
// Controls panel, or Gamepad learn on the knob's own menu).
export default class GamepadIn {
  static get config() {
    return {
      voiceless: true,        // where the pad is is the same for every voice

      inputs: {
        pad: {
          type: 'scalar', port: false, format: 'uint',
          min: 1, max: 4, step: 1, default: 1,
        },

        // A default is what gives a port a value, and a value is what gives it
        // a message index -- which is the whole of how the pad reaches it
        ...ports(name => ({
          type: 'scalar', port: false, default: 0,
          min: PAD_AXES.includes(name) ? -1 : 0, max: 1,
        })),
      },

      outputs: ports(() => ({type: 'signal'})),
    }
  }


  process(inputs, outputs, ctx) {
    for (const name of PAD_CONTROLS) {
      const out = outputs[name]
      for (let vo = 0; vo < ctx.voices.length; vo++)
        out[vo].fill(inputs[name][vo])
    }
  }
}
