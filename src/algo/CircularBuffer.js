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
    for (let i = 0; i < count; i++) {
      this.buf[this.wptr++] = buf[i]
      this.wptr &= this.mask
    }

    this.fill = Math.min(this.size, this.fill + count)
  }


  fillWith(value, count) {
    for (let i = 0; i < count; i++) {
      this.buf[this.wptr++] = value
      this.wptr &= this.mask
    }

    this.fill = Math.min(this.size, this.fill + count)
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