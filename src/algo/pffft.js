// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The one place a pffft instance is made.  Both callers want the same three
// imports and the same start-up; what differs is only what they allocate
// afterwards and which of the exports they use.
//
// Every view of the wasm heap dies when it grows, and a detached one does not
// throw on write -- it silently drops it, which reads downstream as a DSP bug
// rather than as a memory one.  Growth reaches here and nowhere else, so this
// renews the view the memcpy import holds and hands the new buffer to a caller
// keeping views of its own.
//
// The exports are single letters: the module is built with its symbols
// minified.  `d` memory, `e` __wasm_call_ctors, `f`/`h` aligned malloc and
// free, `k`/`l` new and destroy setup, `m` zreorder, `n` zconvolve_accumulate,
// `o` transform, `p` transform_ordered, `j` simd size.
export function instantiate(module, onGrow) {
  if (!module) throw TypeError('FFT WASM module not loaded')

  const self    = {}
  const imports = {a: {
    a() {throw new Error('WASM assertion failed')},
    c(dest, src, num) {self.bytes.copyWithin(dest, src, src + num)},

    b(bytes) {
      const pages = (bytes - self.memory.buffer.byteLength + 65535) >>> 16

      try {
        self.memory.grow(pages)
        self.bytes = new Uint8Array(self.memory.buffer)
        onGrow?.(self.memory.buffer)
        return 1
      } catch (e) {return 0}
    },
  }}

  const instance = new WebAssembly.Instance(module, imports)

  self.exports = instance.exports
  self.memory  = self.exports.d
  self.bytes   = new Uint8Array(self.memory.buffer)
  self.exports.e()

  return self
}
