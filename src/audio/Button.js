// A latching button: press it and the output stays at 1 until it is pressed
// again.  See Momentary for the one that is on only while it is held.
//
// What it says on it is the instance's, kept in `data` so the inspector can
// edit it like any other setting -- a row of buttons wants to say what each
// one does (see ui/ButtonCtrl.vue, which reads it).
export default class Button {
  static get config() {
    return {
      width:  1,
      height: 1,
      inputs: {
        button: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 0,
        }
      },
      outputs: {signal: {}},
      data: {label: ''},
      controls: [{path: ['label'], label: 'Text', ui: 'text'}],
      // The one output sits half way down the side rather than at the top: a
      // port anchored on both edges is centred between them (see UIView.dims)
      ui: [
        {ui: 'button', input: 'button', boxed: true, w: 1, h: 0.85, t: 0.075},
        {ui: 'port', output: 'signal', units: 'cells', r: -0.13, t: 0, b: 0}
      ],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.signal[vo].fill(inputs.button[vo])
  }
}
