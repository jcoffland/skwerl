/**
 * Send parameter changes, lock free, no gc, between UI and real-time
 *
 * A trimmed down JavaScript version of original code by Paul Adenot.
 *
 * Original: https://github.com/padenot/ringbuf.js
 * License: Mozilla Public License 2.0
 */


const SIZE_ELEMENT = 5


export default class ParameterQueue {
  constructor(ringbuf) {
    if (ringbuf.type() !== 'Uint8Array')
      throw new TypeError('Requires Uint8Array ring buffer')

    this.ringbuf = ringbuf
    this.mem     = new ArrayBuffer(SIZE_ELEMENT)
    this.array   = new Uint8Array(this.mem)
    this.view    = new DataView(this.mem)
  }


  full()  {return this.ringbuf.space() < SIZE_ELEMENT}
  empty() {return this.ringbuf.fill()  < SIZE_ELEMENT}


  push(index, value) {
    if (this.full()) return false

    this.view.setUint8(0, index)
    this.view.setFloat32(1, value)

    return this.ringbuf.push(this.array) === SIZE_ELEMENT
  }


  pop() {
    if (this.empty()) return false

    this.ringbuf.pop(this.array)
    const index = this.view.getUint8(0)
    const value = this.view.getFloat32(1)

    return {index, value}
  }
}
