export default class BlockQueue {
  constructor(ringbuf) {
    if (ringbuf.type() !== 'Uint8Array')
      throw new TypeError('Requires Uint8Array ring buffer')

    this.ringbuf = ringbuf
    this.mem     = new ArrayBuffer(8)
    this.hdr     = new Uint8Array(this.mem)
    this.hdrView = new DataView(this.mem)
    this.haveHdr = false
  }


  push(index, block, length = block.length) {
    if (1 << 30 < index) throw TypeError('Index out of range')
    if (1 << 30 < length)
      throw TypeError(`Block size ${length} too large`)

    if (this.ringbuf.space() < this.hdr.length + length) return false

    this.hdrView.setUint32(0, index)
    this.hdrView.setUint32(4, length)

    return this.ringbuf.push(this.hdr) == this.hdr.length &&
      this.ringbuf.push(block, length) == block
  }


  pop(block) {
    if (!this.haveHdr) {
      if (this.ringbuf.fill() < this.hdr.length)
        return {index: undefined, length: 0}

      this.ringbuf.pop(this.hdr)
      this.haveHdr = true
    }

    const index  = this.hdrView.getUint32(0)
    const length = this.hdrView.getUint32(4)

    if (!length) {
      this.haveHdr = false
      return {index, length}
    }

    if (this.ringbuf.fill() < length) return {index: undefined, length: 0}

    if (block.length < length)
      throw TypeError(`Block size ${block.length} too small`)

    this.haveHdr = false
    if (this.ringbuf.pop(block, length) != length)
      throw TypeError('Failed to read block')

    return {index, length}
  }
}
