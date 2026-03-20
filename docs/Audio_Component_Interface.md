# Audio Component Interface

Defines a JavaScript Audio Component and it's interface with the Audio Engine.

## Global Context

The `ctx` object contains the following:

 - `voices`: size of the voice array in audio and signal buffers
 - `channels`: size of the channel array in audio buffers
 - `rate`: audio sample rate
 - `frame`: Current audio frame
 - `time`: Audio time at start of frame
 - `tempo`: f32 array providing the tempo for each sample
 - `phase`: f32 array (0.0 to 1.0)
 - `update(index, buffer)`: Callback from the component `update()` function.

## Class Methods

 - `static config()`: Return a JSON config object.
   - Data types:
     - `audio`: `[voices][channels][128]`
     - `signal`: `[voices][128]`
     - `scalar`: `[voices]` one value per block
     - `enum`: One string per block

 - `constructor(ctx)`: Initialize state.  All allocations should be done here.
 - `reset()`: A function which resets the component state.
 - `update(ctx)`: Called ~30Hz. Populate `state` buffers for UI visualization.
 - `process(inputs, outputs, ctx)`: The high-priority DSP loop.

 ## Example

```js
export default class ADSREnvelope {
  constructor(ctx) {
    this.state  = new Array(ctx.voices.length)
    this.visual = new Float32Array(1024)
    this.vbuf   = new Uint8Array(this.visual.buffer)
    ...
  }


  static get config() {
    return {
      inputs: {
        audio:   {type: 'audio'},
        gate:    {type: 'signal'},
        type:  {
          type: 'enum',
          choices: ['adsr', 'ad', 'ar', 'pluck'],
        },
        attack:  {
          type:     'scalar',
          ui:       'knob',
          scale:    'log',
          label:    'Attack',
          min:      0.0,
          max:      8.0,
          default:  0.2,
          format:   'duration',
        },
        ...
      },

      outputs: {
        audio: {type: 'audio'},
        env:   {type: 'signal'},
      },

      state: {visual: {ui: 'adsr'}}
    }
  }


  update(config, ctx) {
    if (this.changed) {
      this.changed = false

      // Update visual
      ...

      // Send visual bytes using engine supplied state index
      ctx.update(config.state.visual._index, this.vbytes)
    }
  }


  process(inputs, outputs, ctx) {
    const type = inputs.type

    if (type != this.lastType) this.changed = true

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const state  = this.state[vo]
      const attack = Math.max(0.001, inputs.attack[vo])
      ...
      for (let s = 0; s < 128; s++) {
        const gate = inputs.gate[vo][s]
        ...
        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch][s] = inputs.audio[vo][ch][s] * state.level

        outputs.env[vo][s] = state.level
      }
    }
  }
}
```