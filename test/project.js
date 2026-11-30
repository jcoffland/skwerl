// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The .skwerl container.  A project with nothing extra stays the JSON text it
// has always been; one carrying media becomes a zip holding that same JSON.
//
// What this pins down is that reading does not have to be told which it got:
// every project ever written is plain text with no marker saying so, so the
// only thing that can distinguish them is the zip's own magic -- and a reader
// that guesses wrong either throws on a parse or hands back a project with the
// media silently missing.
//
//   node test/project.js
import {packProject, unpackProject} from '../src/engine/projectFile.js'
import {check, done} from './lib/check.js'

const PROJECT = {
  project: 'test', bpm: 140,
  components: {samp: {type: 'Sampler', data: {src: 'blob:' + 'a'.repeat(64)}}},
  connections: [],
}

const json = JSON.stringify(PROJECT, null, 2)


// --- Nothing extra ----------------------------------------------------------
const plain = await packProject(json)
check('a project with no media is the string it was',
  plain === json, typeof plain)

const back = await unpackProject(plain)
check('...and reads back as itself',
  JSON.stringify(back.project) == JSON.stringify(PROJECT) && !back.blobs.size)

// What every project written so far looks like arriving from a file
const asBytes = new TextEncoder().encode(json)
const fromFile = await unpackProject(asBytes.buffer)
check('...whether it arrives as text or as bytes',
  JSON.stringify(fromFile.project) == JSON.stringify(PROJECT))


// --- Carrying media ---------------------------------------------------------
// Bytes that are not text and do not compress, so a container that mangled
// them or a reader that decoded them as text would both show up here
const audio = new Uint8Array(64 * 1024)
for (let i = 0; i < audio.length; i++) audio[i] = (i * 2654435761) & 0xff

const A = 'a'.repeat(64), B = 'b'.repeat(64)
const blobs = new Map([[A, new Blob([audio])],
  [B, new Blob([new Uint8Array([1, 2, 3])])]])

const packed = await packProject(json, blobs)
check('a project with media is a zip', packed instanceof Blob,
  `${packed.size} bytes`)

const head = new Uint8Array(await packed.slice(0, 4).arrayBuffer())
check('...with the magic that says so',
  head[0] == 0x50 && head[1] == 0x4b && head[2] == 3 && head[3] == 4)

const out = await unpackProject(packed)
check('...holding the same project',
  JSON.stringify(out.project) == JSON.stringify(PROJECT))

check('...and every blob that went in', out.blobs.size == 2 &&
  out.blobs.has(A) && out.blobs.has(B), [...out.blobs.keys()].join())

const got = new Uint8Array(await out.blobs.get(A).arrayBuffer())
let same  = got.length == audio.length
for (let i = 0; i < audio.length && same; i++) same = got[i] == audio[i]

check('...byte for byte', same, `${got.length} of ${audio.length}`)

const small = new Uint8Array(await out.blobs.get(B).arrayBuffer())
check('...including one too small to compress',
  small.length == 3 && small[0] == 1 && small[2] == 3)

done('project')
