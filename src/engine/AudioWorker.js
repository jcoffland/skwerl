// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const subarray = (buf, start, size) => buf.subarray(start, start + size)


export default class AudioWorker {
  metaSize = 0


  constructor(ctx) {
    this.ctx = ctx
    this.ctx.onmessage = ({data}) => this._process(data)
  }


  post(msg) {this.ctx.postMessage(msg)}


  _process(data) {
    try {
      const {channels, length, channelData} = data
      const metaSize = this.metaSize

      const frames = Math.ceil(length / _BLOCK_)
      const total  = (channels * _BLOCK_) + metaSize
      const sab    = new SharedArrayBuffer(frames * total * 4)
      const f32    = new Float32Array(sab)

      const chSize = frames * _BLOCK_
      const chBufs = []
      for (let ch = 0; ch < channels; ch++)
        chBufs.push(subarray(f32, ch * chSize, chSize))

      const metaBuf = subarray(f32, channels * chSize, metaSize * frames)

      for (let frame = 0; frame < frames; frame++) {
        const input = []

        // Copy channels
        for (let ch = 0; ch < channels; ch++) {
          const buf = subarray(chBufs[ch], frame * _BLOCK_, _BLOCK_)
          input.push(buf)

          for (let s = 0; s < _BLOCK_; s++) {
            const idx = frame * _BLOCK_ + s
            buf[s] = idx < length ? channelData[ch][idx] : 0
          }
        }

        // Process block
        if (metaSize) {
          const output = subarray(metaBuf, frame * metaSize, metaSize)
          this.process(input, output)
          ptr += metaSize
        }

        if (!(i % (_BLOCK_ * 10)))
          this.post({status: 'progress', progress: i / length})
      }

      this.post({status: 'complete', buffer: sab, channels, frames, metaSize})

    } catch (e) {
      this.post({status: 'failed', error: e.message})
    }
  }


  process(input, output) {}
}