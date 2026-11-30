// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A curve per voice, for a component whose display is computed rather than
// sampled -- a shaper's transfer curve, a waveshaper's cycle.  Modulate what
// shapes it and every voice draws its own (see SignalPlot).
//
// Payload: [NaN, current voice, points] then, per voice, [live, ...points].
// The NaN head is what tells a plot this is a voice payload rather than the
// bare curve a component used to send: no sample can be one, since a NaN in the
// bus halts the engine, and it means every face built against the old format
// keeps working untouched.
//
// A voice is re-rendered only when its parameters have moved, and the message
// only goes out when something did -- so a patch nobody is modulating costs one
// render and nothing after it.
const HEAD = 3

export default class VoicePlot {
  constructor(voices, points, nParams) {
    this.points  = points
    this.stride  = points + 1
    this.nParams = nParams

    this.out   = new Float32Array(HEAD + voices * this.stride)
    this.bytes = new Uint8Array(this.out.buffer)
    this.last  = new Float32Array(voices * nParams).fill(NaN)

    this.out[0] = NaN
    this.out[2] = points
  }


  _base(vo) {return HEAD + vo * this.stride}


  // Something every voice draws with has changed -- a mode, a type -- so none
  // of what was rendered still stands
  reset() {this.last.fill(NaN)}


  // One voice's points, to be written by whoever renders the curve
  curve(vo) {
    const base = this._base(vo) + 1
    return this.out.subarray(base, base + this.points)
  }


  // Has anything this voice draws with moved since it was last rendered?
  _moved(vo, params) {
    const at = vo * this.nParams
    let moved = false

    for (let i = 0; i < this.nParams; i++)
      if (this.last[at + i] !== params[i]) {
        this.last[at + i] = params[i]
        moved = true
      }

    return moved
  }


  // Once a block, from the component's update().  `params(vo)` returns what
  // that voice draws with; `render(curve, vo)` fills its points.
  //
  // `ref` is a voice to draw even when it is silent.  Without one, a patch with
  // nothing sounding publishes no curve at all and the view is blank -- which is
  // most of a stopped project's life, and exactly when a shape is being
  // authored.  It is drawn as live because the curve IS what a signal would go
  // through; what a silent voice has nothing to show is the LEVEL BAND, and that
  // stays empty on its own (see Distortion, where lo == hi means "nothing sat
  // here").
  update(config, ctx, key, params, render, ref = -1) {
    let dirty = false

    if (this.out[1] != ctx.lastVoice) {
      this.out[1] = ctx.lastVoice
      dirty = true
    }

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const base = this._base(vo)
      const live = ctx.voices[vo].active || vo == ref ? 1 : 0

      if (this.out[base] != live) {
        this.out[base] = live
        dirty = true
      }

      if (!live) continue

      const p = params(vo)
      if (!this._moved(vo, p)) continue

      render(this.curve(vo), vo)
      dirty = true
    }

    if (dirty) ctx.update(config.state[key]._index, this.bytes)
  }
}
