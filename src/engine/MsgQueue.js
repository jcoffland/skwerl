// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import MsgType from './MsgType.js'

// type u8, index u32, data f32 (a BLOCK's length), aux f32 -- a VALUE's ramp
// time in ms (see BufferEngine._ramp)
const HDR = 13


export default class MsgQueue {
  constructor(ringbuf, read = true) {
    if (ringbuf.type() !== 'Uint8Array')
      throw new TypeError('Requires Uint8Array ring buffer')

    this.read    = read
    this.ringbuf = ringbuf
    this.mem     = new ArrayBuffer(HDR)
    this.hdr     = new Uint8Array(this.mem)
    this.hdrView = new DataView(this.mem)
    this.haveHdr = false
  }


  // The index goes out as a u32, so anything that is not one -- the `undefined`
  // of a port the audio thread never registered, most of all -- would land as a
  // 0 and be reported at the far end as a message for an index nobody has.
  // Refused rather than thrown on: the audio thread pushes from inside
  // process(), where nothing catches, and losing a state update is not worth
  // losing the worklet over.  The UI checks before it gets here (see
  // AudioEngine.sendMsg), so a refusal is a bug in a component's ctx.update.
  // A RESET is about no index at all, and goes as 0.
  push(type, index, data, length = data?.length, aux = 0) {
    if (this.read) throw TypeError('Cannot write to read end of queue')
    if (type < 0 || 1 << 8 < type) throw TypeError('Message type out of range')
    if (1 << 30 < index) throw TypeError('Message index out of range')
    if (type != MsgType.RESET && !(Number.isInteger(index) && 1 <= index))
      return false

    const isBlock  = type == MsgType.BLOCK
    const totalLen = HDR + (isBlock ? length : 0)

    if (1 << 30 < totalLen)
      throw TypeError(`Message size ${totalLen} too large`)

    if (this.ringbuf.space() < totalLen) return false

    this.hdrView.setUint8( 0, type)
    this.hdrView.setUint32(1, index)

    if (isBlock) this.hdrView.setUint32(5, length)
    else this.hdrView.setFloat32(5, data)
    this.hdrView.setFloat32(9, aux)

    this.ringbuf.push(this.hdr)
    if (isBlock) this.ringbuf.push(data, length)

    return true
  }


  pop(block) {
    if (!this.read) throw TypeError('Cannot read from write end of queue')

    if (!this.haveHdr) {
      if (this.ringbuf.fill() < this.hdr.length) return

      this.ringbuf.pop(this.hdr)
      this.haveHdr = true
    }

    const type    = this.hdrView.getUint8(0)
    const index   = this.hdrView.getUint32(1)

    if (type == MsgType.BLOCK) {
      const length = this.hdrView.getUint32(5)

      if (!length) {
        this.haveHdr = false
        return {type, index, length}
      }

      if (this.ringbuf.fill() < length) return

      if (block == undefined || block.length == undefined)
        throw TypeError('Read block required')

      if (block.length < length)
        throw TypeError(`Read block size ${block.length} too small`)

      this.haveHdr = false
      if (this.ringbuf.pop(block, length) != length)
        throw TypeError('Failed to read block')

      return {type, index, length}
    }

    this.haveHdr = false
    return {type, index, data: this.hdrView.getFloat32(5),
      aux: this.hdrView.getFloat32(9)}
  }
}
