const nextPowerOf2 = n => (2 ** Math.ceil(Math.log2(n))) | 0


export default class CircularBuffer {
  constructor(minSize, type = Float32Array) {
    this.size = nextPowerOf2(minSize)
    this.buf  = new type(this.size)
    this.mask = this.size - 1
    this.buf.fill(0)
    this.clear()
  }


  get empty() {return this.wptr == this.rptr}
  get fill()  {return (this.wptr - this.rptr + this.size) & this.mask}
  get space() {return this.size - this.fill}
  get full()  {return this.rptr == (this.wptr + 1) & this.mask}


  clear() {this.rptr = this.wptr = 0}


  write(buf, size) {
    for (let i = 0; i < size; i++) {
      this.buf[this.wptr] = buf[i]
      this.wptr = (this.wptr + 1) & this.mask

      if (this.wptr == this.rptr)
        this.rptr = (this.rptr + 1) & this.mask
    }
  }


  read(buf, size) {
    for (let i = 0; i < size && !this.empty; i++) {
      buf[i] = this.buf[this.rptr]
      this.rptr = (this.rptr + 1) & this.mask
    }
  }


  consume(size) {
    this.rptr = (this.rptr + Math.min(size, this.fill)) & this.mask
  }
}