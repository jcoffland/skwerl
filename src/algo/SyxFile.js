// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// DX7 preset sysex: the 32-preset bulk dump and the single-preset dump, read
// into the preset documents PM-6 plays (docs/PM6.md, "The preset") and written
// back.
//
// The two dumps hold the same parameters in different layouts: the bulk one
// packs a preset into 128 bytes, several parameters to a byte, the single one
// gives every parameter a byte of its own.  One table below says where each
// lives in both.  Either way the operators come 6 down to 1; a preset document
// lists them 1 to 6.

export const CURVES = ['-lin', '-exp', '+exp', '+lin']
export const WAVES  =
  ['triangle', 'saw down', 'saw up', 'square', 'sine', 's&h']

const BULK = 9, SINGLE = 0                  // the dumps' format numbers
const PACKED = 128, UNPACKED = 155          // one preset's bytes in each
const OP_PACKED = 17, OP_UNPACKED = 21      // ...and one operator's
const NAME = 10

// A row: the parameter's path in the document, its largest raw value, its byte
// and bit in the packed preset, its byte in the unpacked one, and how a raw
// value becomes the document's -- an offset, a list of names, or Boolean.  The
// raw value's width is the bit length of its largest.
//
// Bulk dumps in the wild carry values past the largest, and junk in the bits a
// parameter does not use: both are clamped and masked on the way in, as a DX7
// does.
const rates  = (path, byte, index) =>
  [0, 1, 2, 3].map(i => [`${path}.${i}`, 99, byte + i, 0, index + i])

const OP = [
  ...rates('eg.rates', 0, 0),
  ...rates('eg.levels', 4, 4),
  ['scale.break',       99, 8,  0, 8],
  ['scale.left.depth',  99, 9,  0, 9],
  ['scale.right.depth', 99, 10, 0, 10],
  ['scale.left.curve',  3,  11, 0, 11, CURVES],
  ['scale.right.curve', 3,  11, 2, 12, CURVES],
  ['rateScale',         7,  12, 0, 13],
  ['ampSens',           3,  13, 0, 14],
  ['velSens',           7,  13, 2, 15],
  ['level',             99, 14, 0, 16],
  ['fixed',             1,  15, 0, 17, Boolean],
  ['coarse',            31, 15, 1, 18],
  ['fine',              99, 16, 0, 19],
  ['detune',            14, 12, 3, 20, -7],
]

const PRESET = [
  ...rates('pitchEG.rates', 102, 126),
  ...rates('pitchEG.levels', 106, 130),
  ['algorithm',  31, 110, 0, 134, 1],
  ['feedback',   7,  111, 0, 135],
  ['keySync',    1,  111, 3, 136, Boolean],
  ['lfo.speed',  99, 112, 0, 137],
  ['lfo.delay',  99, 113, 0, 138],
  ['lfo.pmd',    99, 114, 0, 139],
  ['lfo.amd',    99, 115, 0, 140],
  ['lfo.sync',   1,  116, 0, 141, Boolean],
  ['lfo.wave',   5,  116, 1, 142, WAVES],
  ['lfo.pms',    7,  116, 4, 143],
  ['transpose',  48, 117, 0, 144, -24],
]

const bits = max => max.toString(2).length

const fromRaw = (raw, as) =>
  as === Boolean ? !!raw : Array.isArray(as) ? as[raw] : raw + (as ?? 0)

const toRaw = (v, as) =>
  as === Boolean ? +v : Array.isArray(as) ? as.indexOf(v) : v - (as ?? 0)


// A path's last key is the value's; a key before a number holds an array
function put(o, path, v) {
  const keys = path.split('.')
  keys.slice(0, -1).forEach((k, i) =>
    o = o[k] ??= isNaN(keys[i + 1]) ? {} : [])
  o[keys.at(-1)] = v
}


const get = (o, path) => path.split('.').reduce((o, k) => o[k], o)


// The parameters of one table out of `bytes` from `at`, into `o`: packed reads
// a field's bits, unpacked a byte of its own
function readRows(rows, bytes, at, packed, o) {
  for (const [path, max, byte, shift, index, as] of rows) {
    const raw = packed ?
      bytes[at + byte] >> shift & (1 << bits(max)) - 1 : bytes[at + index]
    put(o, path, fromRaw(Math.min(raw, max), as))
  }
  return o
}


function writeRows(rows, o, bytes, at, packed) {
  for (const [path, max, byte, shift, index, as] of rows) {
    const raw = Math.max(0, Math.min(max, Math.round(toRaw(get(o, path), as))))
    if (packed) bytes[at + byte] |= raw << shift
    else bytes[at + index] = raw
  }
}


// Printable ASCII only: the DX7's own characters past it (a yen for the
// backslash, arrows for the tilde and DEL) come out as spaces
const readName = (bytes, at) =>
  String.fromCharCode(...bytes.subarray(at, at + NAME)
    .map(c => c < 32 || 126 < c ? 32 : c)).trimEnd()


function writeName(name, bytes, at) {
  for (let i = 0; i < NAME; i++) {
    const c = name.charCodeAt(i)
    bytes[at + i] = 32 <= c && c <= 126 ? c : 32
  }
}


function readPreset(bytes, at, packed) {
  const opBytes = packed ? OP_PACKED : OP_UNPACKED
  const ops = []

  for (let op = 5; 0 <= op; op--)
    ops.push(readRows(OP, bytes, at + op * opBytes, packed, {}))

  const v = {name: readName(bytes, at + (packed ? 118 : 145))}
  readRows(PRESET, bytes, at, packed, v)
  v.ops = ops

  return v
}


function writePresetAt(v, bytes, at, packed) {
  const opBytes = packed ? OP_PACKED : OP_UNPACKED

  v.ops.forEach((o, i) => writeRows(OP, o, bytes, at + (5 - i) * opBytes,
    packed))
  writeRows(PRESET, v, bytes, at, packed)
  writeName(v.name, bytes, at + (packed ? 118 : 145))
}


// What a DX7 calls INIT VOICE, as its single-preset dump: one sine at full
// level on algorithm 1.  An operator's bytes, then the preset's after the six
// of them.
const INIT_OP =
  [99, 99, 99, 99, 99, 99, 99, 0, 39, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 7]
const INIT = [99, 99, 99, 99, 50, 50, 50, 50, 0, 0, 1, 35, 0, 0, 0, 1, 0, 3, 24]

export function initPreset() {
  const bytes = new Uint8Array(UNPACKED)
  for (let op = 0; op < 6; op++) bytes.set(INIT_OP, op * OP_UNPACKED)
  bytes[5 * OP_UNPACKED + 16] = 99          // OP1, the last, at full level
  bytes.set(INIT, 6 * OP_UNPACKED)
  writeName('INIT VOICE', bytes, 145)

  return readPreset(bytes, 0, false)
}


// Every preset in `data`, which may hold any number of dumps back to back.  A
// message that is not a DX7 preset dump is skipped.  Checksums are not checked:
// files with bad ones are common, and the DX7 itself only warns.
function parse(data) {
  const bytes  = ArrayBuffer.isView(data) ? data : new Uint8Array(data)
  const presets = []

  for (let p = 0; p < bytes.length; p++) {
    if (bytes[p] != 0xf0) continue
    const yamaha = bytes[p + 1] == 0x43 && !(bytes[p + 2] & 0xf0)
    const format = bytes[p + 3]
    const body   = p + 6

    if (yamaha && format == BULK && body + 32 * PACKED <= bytes.length) {
      for (let i = 0; i < 32; i++)
        presets.push(readPreset(bytes, body + i * PACKED, true))
      p = body + 32 * PACKED

    } else if (yamaha && format == SINGLE && body + UNPACKED <= bytes.length) {
      presets.push(readPreset(bytes, body, false))
      p = body + UNPACKED
    }
  }

  if (!presets.length) throw 'Not a DX7 preset dump'
  return {presets}
}


// A whole sysex message around `n` bytes of body, with its checksum
function message(format, n, fill) {
  const bytes = new Uint8Array(n + 8)
  bytes.set([0xf0, 0x43, 0, format, n >> 7, n & 0x7f])
  fill(bytes, 6)

  let sum = 0
  for (let i = 6; i < n + 6; i++) sum += bytes[i]
  bytes[n + 6] = -sum & 0x7f
  bytes[n + 7] = 0xf7

  return bytes
}


// A bulk dump of up to 32 presets, the rest INIT VOICE as a DX7 fills them
function write(presets) {
  const all = presets.slice(0, 32)
  while (all.length < 32) all.push(initPreset())

  return message(BULK, 32 * PACKED, (bytes, at) =>
    all.forEach((v, i) => writePresetAt(v, bytes, at + i * PACKED, true)))
}


const writePreset = v =>
  message(SINGLE, UNPACKED, (bytes, at) => writePresetAt(v, bytes, at, false))


export default {parse, write, writePreset}
