// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class Updater {
  // `cfg` is the port config this one publishes, where it has one: two
  // addresses may hold a subscription on one port and each has to be able to
  // say whether the OTHER is still listening through the same object (see
  // AudioComponent.onInputMsg).
  constructor(cb, cfg = null) {
    this.cb      = cb
    this.cfg     = cfg
    this.randIdx = (Math.random() * 32) | 0
  }


  update(ctx) {
    const tick = (ctx.time * 30) | 0

    if (tick != this.lastTick && !((this.randIdx + tick) & 1)) {
      this.lastTick = tick
      this.cb(ctx)
    }
  }
}