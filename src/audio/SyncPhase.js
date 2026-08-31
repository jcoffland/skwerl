import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'


// SyncPhase: a transport-locked phase producer for LFOs.  A note-division
// select + rate knob map the global beat position (ctx.beat) to a stereo phase
// bus (0..1), so the cycle stays aligned to the transport regardless of when
// it started.  `gate` pulses for one sample at each cycle wrap.  Feed `phase`
// into a Waveshaper for an LFO; use `gate` to clock a SampleHold.
//
// `reset` restarts the cycle on a rising edge, per voice -- a mono trigger is
// broadcast to every voice, so one button restarts them all (see voiceMap).
//
// Rate multiplies the cycle frequency.  `sync` decides what a CHANGE to it
// means: locked to the transport's grid (the default), or free-running from
// where the cycle already is.  See process().

const pWrap = p => p - Math.floor(p)

export default class SyncPhase {
  constructor(ctx) {
    const nv = ctx.voices.length

    this.lastFrac  = new Float32Array(nv)  // Prev cycle phase
    this.lastRate  = new Float32Array(nv)  // Prev rate, 0 = unset
    this.lastReset = new Float32Array(nv)  // Prev reset level, for the edge
    this.lastSync  = new Float32Array(nv)  // Prev sync flag, for the edge
    this.origin    = new Float64Array(nv)  // Beat cycles run from
    this.endBeat   = 0                     // Beat this block ends at
  }


  static get config() {
    return {
      name:   'Sync Phase',
      cat:    'oscillator',
      width:  2,
      height: 1,
      inputs: {
        div:   {type: 'enum', choices: DIVISIONS, default: '1/4'},
        reset: {type: 'signal'},

        sync: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        },

        rate: {
          type:    'signal',
          scale:   'ratio',
          min:     1 / 32,
          max:     32,
          default: 1,
          rest:    1,     // a multiplier rests at unity, not at its floor
        },

        stereo: {
          type:    'scalar',
          scale:   'linear',
          min:     -1,
          max:     1,
          default: 0,
          format:  'percent',
        },
      },

      outputs: {
        phase: {type: 'audio'},
        gate:  {type: 'signal'},
      },

      ui: [
        {input: 'rate',   ui: 'knob', l: 0, t: 0, w: 0.5, h: 1},
        {input: 'stereo', ui: 'knob', r: 0, t: 0, w: 0.5, h: 1},
        {input: 'sync',   ui: 'button', icon: 'unlock', onIcon: 'lock',
          l: 0.55, t: 0.04, w: 0.9, h: 0.34},
        {input: 'div',    ui: 'select', l: 0.5, b: 0.1, w: 1, h: 1},
      ]
    }
  }


  process(inputs, outputs, ctx) {
    const bpc = beatsFor(inputs.div)
    if (!bpc) return

    // Where the transport ends this block, accumulated the way the processor
    // accumulates it, so a transport running on lands here EXACTLY and anything
    // else is a seek or a loop wrap.  Those drop every origin: a modulated rate
    // leaves the cycle off the grid (below) with nothing to put it back, and
    // relocating the transport is the one moment a jump costs nothing.
    let end = ctx.beat
    for (let s = 0; s < _BLOCK_; s++) end += ctx.bps[s]

    if (ctx.beat != this.endBeat) this.origin.fill(0)
    this.endBeat = end

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const rate   = inputs.rate[vo]
      const reset  = inputs.reset[vo]
      const synced = 0 < inputs.sync[vo]
      const stereo = inputs.stereo[vo] * 0.5
      const out    = outputs.phase[vo]
      const gate   = outputs.gate[vo]
      let beat     = ctx.beat
      let last     = this.lastFrac[vo]
      let lr       = this.lastRate[vo]
      let lz       = this.lastReset[vo]
      let ly       = this.lastSync[vo]
      let org      = this.origin[vo]

      // Sync coming back on re-locks to the transport's own grid.  Only on the
      // EDGE: while it is on the origin is left alone, so a reset holds.
      if (synced && !ly) org = 0
      ly = synced ? 1 : 0

      for (let s = 0; s < _BLOCK_; s++) {
        const rt = rate[s]
        const rz = reset[s]
        let restart = 0

        // A rising edge on `reset` puts the cycle at 0 from this beat.  In sync
        // mode it is the one thing that moves the origin, so the grid the cycle
        // holds to becomes the one the reset started.
        if (0 < rz && lz <= 0) {
          org     = beat
          restart = 1
        }
        lz = rz

        // Cycles elapsed is the INTEGRAL of the rate, and `beat * rate` is only
        // that while the rate holds.  Moving it re-maps the whole cycle under
        // the head instead of speeding it up, by the beat times the change --
        // which grows without bound as the song plays, and runs the phase
        // BACKWARDS wherever the rate falls.  Off sync, a change re-anchors at
        // the beat it lands on, leaving the cycle where it is; done per sample
        // that IS the integral, exactly.  A rate of zero has no origin to
        // measure from, so it drops the anchor rather than dividing by it.
        if (rt != lr) {
          if (!synced && lr && rt) org = beat - (beat - org) * lr / rt
          lr = rt
        }

        // What sync buys and what it costs.  On, the origin stays put and the
        // cycle is closed-form off the beat: exact whatever the tempo did, right
        // after a seek, and the same grid in every voice -- but a rate that
        // MOVES sweeps the phase both ways, because that expression is a
        // position and not a distance covered.  Off, the phase only ever
        // advances, and an origin that has moved measures from where the cycle
        // was rather than from beat 0.
        const frac = pWrap((beat - org) * rt / bpc)
        gate[s]    = (restart || frac < last) ? 1 : 0   // Reset, or a wrap
        last       = frac

        for (let ch = 0; ch < _CHS_; ch++) {
          const chOff = (ch & 1) ? -stereo : stereo
          out[ch][s]  = pWrap(frac + chOff)
        }

        beat += ctx.bps[s]
      }

      this.lastFrac[vo]  = last
      this.lastRate[vo]  = lr
      this.lastReset[vo] = lz
      this.lastSync[vo]  = ly
      this.origin[vo]    = org
    }
  }
}
