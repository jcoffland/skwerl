// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const nextPowerOf2 = n => (2 ** Math.ceil(Math.log2(n))) | 0


export default class CircularBuffer {
  constructor(minSize, type = Float32Array) {
    this.size = nextPowerOf2(minSize)
    this.buf  = new type(this.size)
    this.mask = this.size - 1
    this.clear()
  }


  get full()  {return this.fill == this.size}
  get empty() {return !this.fill}
  get space() {return this.size - this.fill}
  get rptr()  {return (this.wptr - this.fill + this.size) & this.mask}


  clear() {this.fill = this.wptr = 0}


  write(buf, count) {
    let wptr = this.wptr

    for (let i = 0; i < count; i++) {
      this.buf[wptr++] = buf[i]
      wptr &= this.mask
    }

    this.advance(count)
  }


  advance(count) {
    this.wptr = (this.wptr + count) & this.mask
    return this.fill = Math.min(this.size, this.fill + count)
  }


  fillWith(value, count) {
    for (let i = 0; i < count; i++) {
      this.buf[this.wptr++] = value
      this.wptr &= this.mask
    }

    this.advance(count)
  }


  read(buf, count) {
    count    = Math.min(count, this.fill)
    let rptr = this.rptr

    for (let i = 0; i < count; i++) {
      buf[i] = this.buf[rptr++]
      rptr  &= this.mask
    }

    this.fill -= count

    return count
  }


  consume(count) {
    count      = Math.min(count, this.fill)
    this.fill -= count
    return count
  }
}