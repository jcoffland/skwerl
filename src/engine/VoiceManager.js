import VoicePool from './VoicePool.js'


// The two pools every project starts with: the global MIDI pool, which live
// notes are delivered to, and the mono pool that is the default voice domain.
//
// The mono pool is one voice wide, and that is where most of a patch's memory
// goes back: a component sizes its per-voice state from `ctx.voices.length`,
// and a Delay is 4 MiB of delay line per voice.  It is safe to be this narrow
// only because a component is rebuilt when analysis moves it to a domain of a
// different width (AudioComponent.resize).
export default class VoiceManager {
  constructor(ctx) {
    this.ctx  = ctx
    this.pool = new VoicePool(ctx, {keep: true})
    this.mono = new VoicePool(ctx, {size: 1, limit: 1, keep: true})

    ctx.pool      = this.pool    // adopted by the domain a MIDI In roots
    ctx.mono      = this.mono    // where everything runs until a source says so
    ctx.voices    = this.pool.voices
    ctx.voicesOut = this.pool.voicesOut
    ctx.lastVoice = 0
  }


  reset() {
    this.pool.reset()
    this.mono.reset()
  }


  addNoteListener(listener) {
    this.pool.addNoteListener(listener)
    this.mono.addNoteListener(listener)
  }


  removeNoteListener(listener) {
    this.pool.removeNoteListener(listener)
    this.mono.removeNoteListener(listener)
  }


  onMIDINote(data, ctx) {
    const {channel, note, velocity, on} = data
    if (channel != ctx.midiCH) return

    if (on) this.pool.noteOn(note, velocity)
    else this.pool.noteOff(note)
  }


  process(ctx) {
    this.pool.process(ctx)
    // Only the relay for the mono pool: a MIDI Out in the default domain writes
    // its outputs and something has to send them on.  The gate lifecycle is
    // whatever drives the notes, and nothing drives these.
    this.mono.processOutputs(ctx)
    ctx.lastVoice = this.pool.lastVoice
  }
}
