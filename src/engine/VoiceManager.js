import VoicePool from './VoicePool.js'


// Drives the global (MIDI) voice pool.  Live MIDI notes are routed here and
// filtered by channel; the pool handles allocation and the gate lifecycle.
export default class VoiceManager {
  constructor(ctx) {
    this.ctx  = ctx
    this.pool = new VoicePool(ctx, {keep: true})

    ctx.pool      = this.pool     // default domain pool
    ctx.voices    = this.pool.voices
    ctx.voicesOut = this.pool.voicesOut
    ctx.lastVoice = 0
  }


  addNoteListener(listener)    {this.pool.addNoteListener(listener)}
  removeNoteListener(listener) {this.pool.removeNoteListener(listener)}


  onMIDINote(data, ctx) {
    const {channel, note, velocity, on} = data
    if (channel != ctx.midiCH) return

    if (on) this.pool.noteOn(note, velocity)
    else this.pool.noteOff(note)
  }


  process(ctx) {
    this.pool.process(ctx)
    ctx.lastVoice = this.pool.lastVoice
  }
}
