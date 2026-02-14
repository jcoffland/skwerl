/**
 * Send parameter changes, lock free, no gc, between UI and real-time
 *
 * A trimmed down JavaScript version of original code by Paul Adenot.
 *
 * Original: https://github.com/padenot/ringbuf.js
 * License: Mozilla Public License 2.0
 */


const ELEMENT_SIZE = 6


export default class ParameterQueue {
  constructor(ringbuf) {
    if (ringbuf.type() !== 'Uint8Array')
      throw new TypeError('Requires Uint8Array ring buffer')

    this.ringbuf = ringbuf
    this.mem     = new ArrayBuffer(ELEMENT_SIZE)
    this.array   = new Uint8Array(this.mem)
    this.view    = new DataView(this.mem)
  }


  full()  {return this.ringbuf.space() < ELEMENT_SIZE}
  empty() {return this.ringbuf.fill()  < ELEMENT_SIZE}


  push(index, value) {
    if (this.full()) return false

    if (1 << 16 < index) throw TypeError('Index out of range')

    this.view.setUint16(0, index)
    this.view.setFloat32(2, value)

    return this.ringbuf.push(this.array) === ELEMENT_SIZE
  }


  pop() {
    if (this.empty()) return false

    this.ringbuf.pop(this.array)
    const index = this.view.getUint16(0)
    const value = this.view.getFloat32(2)

    return {index, value}
  }
}
