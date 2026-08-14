import {freqToNote, channelInput, toChannel} from '../engine/note.js'


// Live MIDI notes out.  It owns the relay rather than writing a bundle for the
// voice pool to send: the channel belongs to this instance, and the pool sent
// everything on channel 0 because it had no way to know whose voices it was
// relaying.  Two MIDI Outs in one domain shared that one bundle, so the last to
// run won per voice.
//
// The channel a note went out on is remembered per voice, not re-read at
// note-off: whatever the port says by then, the device is holding the note on
// the channel it arrived on.
export default class MIDIOut {
  constructor(ctx) {
    const voices = ctx.voices.length

    this.on   = new Uint8Array(voices)
    this.note = new Int32Array(voices)
    this.chan = new Int32Array(voices)
  }


  static get config() {
    return {
      name:    'MIDI Out',
      sink:    true,
      cat:     'i/o',
      width:   1,
      height:  1,
      inputs:  {
        gate:    {type: 'signal'},
        freq:    {type: 'signal'},
        vel:     {type: 'signal'},
        channel: channelInput(false),
      },
      ui: [{input: 'channel', ui: 'knob', format: 'uint'}],
    }
  }


  reset() {this.on.fill(0)}


  _send(vo, velocity, on, ctx) {
    this.on[vo] = on ? 1 : 0
    ctx.onNote?.({channel: this.chan[vo], note: this.note[vo], velocity, on})
  }


  process(inputs, outputs, ctx) {
    const {gate, freq, vel} = inputs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      // A voice that has gone away still owes a note-off for anything it was
      // holding, or the note hangs on the device for ever.
      if (!ctx.voices[vo].active) {
        if (this.on[vo]) this._send(vo, 0, false, ctx)
        continue
      }

      for (let s = 0; s < _BLOCK_; s++) {
        if (0 < gate[vo][s] && !this.on[vo]) {
          const f = freq[vo][s]
          this.note[vo] = f ? Math.round(freqToNote(f)) : 0
          this.chan[vo] = toChannel(inputs.channel[vo])
          this._send(vo, vel[vo][s] || 0.707, true, ctx)
        }

        if (gate[vo][s] <= 0 && this.on[vo]) this._send(vo, 0, false, ctx)
      }
    }
  }
}
