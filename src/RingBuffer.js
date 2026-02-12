/**
 * A Single Producer - Single Consumer thread-safe wait-free ring buffer
 *
 * A trimmed down JavaScript version of original code by Paul Adenot.
 *
 * Original: https://github.com/padenot/ringbuf.js
 * License: Mozilla Public License 2.0
 */


const copy = (input, inoff, output, outoff, size) => {
  for (let i = 0; i < size; i++)
    output[outoff + i] = input[inoff + i]
}


export default class RingBuffer {
  static allocate(size, type = Float32Array) {
    if (!type.BYTES_PER_ELEMENT) throw TypeError('Pass an ArrayBuffer subclass')
    return new SharedArrayBuffer(8 + (size + 1) * type.BYTES_PER_ELEMENT)
  }


  constructor(sab, type = Float32Array) {
    if (!type.BYTES_PER_ELEMENT) throw TypeError('Pass an ArrayBuffer subclass')

    this.size = Math.floor((sab.byteLength - 8) / type.BYTES_PER_ELEMENT)
    this.wr   = new Uint32Array(sab, 0, 1)
    this.rd   = new Uint32Array(sab, 4, 1)
    this.buf  = new type(sab, 8, this.size)
  }


  push(src, length = src.length, offset = 0) {
    const rd = this._rd
    const wr = this._wr
    if (this._full(rd, wr)) return 0

    const bytes  = Math.min(this._space(rd, wr), length)
    const first  = Math.min(this.size - wr,      bytes)
    const second = bytes - first

    copy(src, offset,         this.buf, wr, first)
    copy(src, offset + first, this.buf,  0, second)

    this._wr = wr + bytes

    return bytes
  }


  pop(dst, length = dst.length, offset = 0) {
    const rd = this._rd
    const wr = this._wr
    if (rd === wr) return 0

    const bytes  = Math.min(this._fill(rd, wr), length)
    const first  = Math.min(this.size - rd,     bytes)
    const second = bytes - first

    copy(this.buf, rd, dst, offset,         first)
    copy(this.buf, 0,  dst, offset + first, second)

    this._rd = rd + bytes

    return bytes
  }


  type()         {return this.buf.constructor.name}
  empty()        {return this._wr === this._rd}
  full()         {return this._full(this._rd, this._wr)}
  capacity()     {return this.size - 1}
  fill()         {return this._fill (this._rd, this._wr)}
  space()        {return this._space(this._rd, this._wr)}

  get _rd()      {return Atomics.load(this.rd, 0)}
  get _wr()      {return Atomics.load(this.wr, 0)}
  set _rd(index) {return Atomics.store(this.rd, 0, this._mod(index))}
  set _wr(index) {return Atomics.store(this.wr, 0, this._mod(index))}

  _mod(index)    {return index % this.size}
  _full(rd, wr)  {return this._mod(wr + 1) === rd}
  _fill(rd, wr)  {return this._mod(wr + this.size - rd)}
  _space(rd, wr) {return this.size - 1 - this._fill(rd, wr)}
}
