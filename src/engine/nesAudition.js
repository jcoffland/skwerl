// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import NESInstrument from '../audio/NESInstrument.js'
import {NOTE, FREQ, GATE, VEL} from './note.js'

// One note of an NES preset, rendered where a file is browsed rather than in
// a patch: the instrument itself, run here for one voice.  Held for `hold`
// seconds, then let go and run until nothing sounds, `most` seconds at the
// outside.  Mono.
export function renderNote(preset, {key = 60, hold = 0.5, most = 3,
  rate = 48000} = {}) {
  const voice = {active: true, live: false, on: true}
  const ctx   = {rate, invRate: 1 / rate, voices: [voice], update() {},
    warn() {}}
  const comp  = new NESInstrument(ctx)
  comp.onEdit({data: {banks: [preset], bank: 0}})

  const lane  = () => new Float32Array(_BLOCK_)
  const note  = NOTE.map(lane)
  note[FREQ].fill(440 * 2 ** ((key - 69) / 12))
  note[VEL].fill(1)

  const inputs  = {note: [note], bank: [lane()], vibrato: [lane()],
    glide: [lane()], tremolo: [lane()], bend: [lane()], filter: 'nes'}
  const outputs = {audio: [[lane(), lane()]]}

  const blocks = []
  const held   = Math.ceil(hold * rate / _BLOCK_)

  for (let b = 0; b * _BLOCK_ < most * rate; b++) {
    note[GATE].fill(b < held ? 1 : 0)
    voice.live = false
    comp.process(inputs, outputs, ctx)
    blocks.push(outputs.audio[0][0].slice())
    if (held < b && !voice.live) break
  }

  const out = new Float32Array(blocks.length * _BLOCK_)
  blocks.forEach((b, i) => out.set(b, i * _BLOCK_))
  return out
}
