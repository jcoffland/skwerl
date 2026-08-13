import VoicePool from './VoicePool.js'


// The two pools every project starts with: the global MIDI pool, which live
// notes are delivered to, and the mono pool that is the default voice domain.
//
// Both are built identically and hold the same number of voices.  What makes
// one mono is only that no note ever reaches it, so voice 0 -- the kept one --
// is the sole voice ever active.  A genuinely narrower pool would be a trap:
// components size their per-voice state from ctx.voices.length in their
// constructor, and would come up short the moment an edit moved one into a
// polyphonic domain.
export default class VoiceManager {
  constructor(ctx) {
    this.ctx  = ctx
    this.pool = new VoicePool(ctx, {keep: true})
    this.mono = new VoicePool(ctx, {keep: true})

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
