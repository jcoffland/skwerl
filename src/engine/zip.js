// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A ZIP just big enough for a .skwerlspace: store or raw deflate, no zip64, no
// encryption.  Deflate is the browser's own CompressionStream, so what is left
// here is headers and a CRC table.
//
// The writer streams.  Entries go to a sink as they are built, so an archive
// can be written straight into a file and never held whole; a stored entry is
// CRC'd in slices and then handed over as a Blob, which is what keeps a
// hundred-megabyte recording out of memory.

const LOCAL = 0x04034b50
const CDIR  = 0x02014b50
const EOCD  = 0x06054b50
const UTF8  = 0x0800        // flag bit 11: the name is UTF-8
const CHUNK = 1 << 20       // CRC slice
const MAX   = 0xffffffff    // past this is zip64, which this is not


const TABLE = (() => {
  const table = new Uint32Array(256)

  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }

  return table
})()


// Chains: crc32(b, crc32(a)) is the CRC of a followed by b
export function crc32(bytes, crc = 0) {
  crc = ~crc

  for (let i = 0; i < bytes.length; i++)
    crc = (crc >>> 8) ^ TABLE[(crc ^ bytes[i]) & 0xff]

  return ~crc >>> 0
}


const utf8    = new TextEncoder
const sizeOf  = part => part.byteLength ?? part.size
const asBlob  = data => data instanceof Blob ? data : new Blob([data])

const pipe = (blob, Codec) =>
  new Response(blob.stream().pipeThrough(new Codec('deflate-raw'))).blob()


// Whole file at once is what a 300MB recording must not do
async function crcOf(blob) {
  let crc = 0

  for (let off = 0; off < blob.size; off += CHUNK)
    crc = crc32(
      new Uint8Array(await blob.slice(off, off + CHUNK).arrayBuffer()), crc)

  return crc
}


const dosTime = ms => {
  const d = new Date(ms)

  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) |
      d.getDate(),
  }
}


function localHeader(e) {
  const buf = new Uint8Array(30 + e.name.length)
  const dv  = new DataView(buf.buffer)

  dv.setUint32(0, LOCAL, true)
  dv.setUint16(4, 20, true)          // version needed
  dv.setUint16(6, UTF8, true)
  dv.setUint16(8, e.method, true)
  dv.setUint16(10, e.time, true)
  dv.setUint16(12, e.date, true)
  dv.setUint32(14, e.crc, true)
  dv.setUint32(18, e.csize, true)
  dv.setUint32(22, e.usize, true)
  dv.setUint16(26, e.name.length, true)
  buf.set(e.name, 30)

  return buf
}


function dirHeader(e) {
  const buf = new Uint8Array(46 + e.name.length)
  const dv  = new DataView(buf.buffer)

  dv.setUint32(0, CDIR, true)
  dv.setUint16(4, 20, true)          // version made by
  dv.setUint16(6, 20, true)          // version needed
  dv.setUint16(8, UTF8, true)
  dv.setUint16(10, e.method, true)
  dv.setUint16(12, e.time, true)
  dv.setUint16(14, e.date, true)
  dv.setUint32(16, e.crc, true)
  dv.setUint32(20, e.csize, true)
  dv.setUint32(24, e.usize, true)
  dv.setUint16(28, e.name.length, true)
  dv.setUint32(42, e.off, true)
  buf.set(e.name, 46)

  return buf
}


export class ZipWriter {
  // `sink` is anything with write(part) and close(): a file's writable stream,
  // or a BlobSink to end up holding the archive.
  constructor(sink) {
    this.sink = sink
    this.dir  = []
    this.off  = 0
  }


  async put(part) {
    await this.sink.write(part)
    this.off += sizeOf(part)
  }


  // `store` skips the deflate for data that is already compressed
  async add(name, data, {store = false, mtime = Date.now()} = {}) {
    const blob = asBlob(data)
    const e    = {name: utf8.encode(name), off: this.off, usize: blob.size,
      method: 0, crc: await crcOf(blob), ...dosTime(mtime)}
    let body   = blob

    if (!store && blob.size) {
      const packed = await pipe(blob, CompressionStream)

      // Deflate grows what does not compress; keep whichever is smaller
      if (packed.size < blob.size) {
        body     = packed
        e.method = 8
      }
    }

    e.csize = body.size
    if (MAX < this.off + e.csize) throw new Error('Workspace exceeds 4GB')

    await this.put(localHeader(e))
    if (body.size) await this.put(body)
    this.dir.push(e)
  }


  // Central directory and end record.  Nothing is readable until this runs.
  async finish() {
    const at  = this.off
    for (const e of this.dir) await this.put(dirHeader(e))

    const end = new Uint8Array(22)
    const dv  = new DataView(end.buffer)

    dv.setUint32(0, EOCD, true)
    dv.setUint16(8, this.dir.length, true)
    dv.setUint16(10, this.dir.length, true)
    dv.setUint32(12, this.off - at, true)
    dv.setUint32(16, at, true)

    await this.put(end)
    await this.sink.close()
  }
}


// For when there is no file to stream into: the parts add up to the archive.
// A Blob of Blobs copies nothing -- the browser keeps the payloads where they
// already are.
export class BlobSink {
  constructor() {this.parts = []}

  write(part) {this.parts.push(part)}
  close()     {this.blob = new Blob(this.parts, {type: 'application/zip'})}
}


export class ZipReader {
  constructor(blob, entries) {
    this.blob    = blob
    this.entries = entries    // name -> {method, crc, csize, usize, off}
  }


  static async open(blob) {
    // The end record is last, behind a comment of up to 64K
    const buf = new Uint8Array(
      await blob.slice(Math.max(0, blob.size - 0xffff - 22)).arrayBuffer())
    const dv  = new DataView(buf.buffer)
    let end   = -1

    for (let i = buf.length - 22; 0 <= i; i--)
      if (dv.getUint32(i, true) == EOCD) {
        end = i
        break
      }

    if (end < 0) throw new Error('Not a zip file')

    const count   = dv.getUint16(end + 10, true)
    const at      = dv.getUint32(end + 16, true)
    const size    = dv.getUint32(end + 12, true)
    const dir     = new DataView(
      await blob.slice(at, at + size).arrayBuffer())
    const entries = new Map
    let p         = 0

    for (let i = 0; i < count; i++) {
      if (dir.getUint32(p, true) != CDIR) throw new Error('Damaged zip')

      const len = dir.getUint16(p + 28, true)

      entries.set(new TextDecoder().decode(
        new Uint8Array(dir.buffer, p + 46, len)), {
        method: dir.getUint16(p + 10, true),
        crc:    dir.getUint32(p + 16, true),
        csize:  dir.getUint32(p + 20, true),
        usize:  dir.getUint32(p + 24, true),
        off:    dir.getUint32(p + 42, true),
      })

      p += 46 + len + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true)
    }

    return new ZipReader(blob, entries)
  }


  has(name) {return this.entries.has(name)}


  // Where an entry's data starts is only known from its local header: the name
  // and extra fields there need not match the directory's.
  async blobOf(name) {
    const e = this.entries.get(name)
    if (!e) throw new Error(`Not in archive: ${name}`)

    const head = new DataView(
      await this.blob.slice(e.off, e.off + 30).arrayBuffer())
    const at   = e.off + 30 +
      head.getUint16(26, true) + head.getUint16(28, true)
    const part = this.blob.slice(at, at + e.csize)

    return e.method ? pipe(part, DecompressionStream) : part
  }


  async text(name) {return (await this.blobOf(name)).text()}
  async json(name) {return JSON.parse(await this.text(name))}
}
