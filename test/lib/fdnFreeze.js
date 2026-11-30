// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One frozen FDN network held for 30s, per job (see lib/pool.js and fdn.js).
//
// Freeze pushes the per-line gains to the clamp, so each of these is ~31s of
// audio through the whole network and they are independent of one another --
// three of them in a row was half of fdn.js's running time.
import {parentPort, workerData} from 'worker_threads'
import {driver} from './driver.js'
import {rms} from './measure.js'

const BLOCK   = 128
const impulse = (ch, s, b) => (!b && !s) ? 1 : 0

const out = []

for (const {mod} of workerData.jobs) {
  const f = await driver('FDNReverb', {mix: 1, decay: 4, mod})

  f.run(60, impulse)
  f.set('freeze', 1)

  out.push({mod,
    early: rms(f.run(400)[0], 0, 400 * BLOCK),
    late:  rms(f.run(11000)[0], 0, 11000 * BLOCK)})
}

parentPort.postMessage(out)
