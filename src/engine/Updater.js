export default class Updater {
  constructor(cb) {
    this.cb      = cb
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