// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// `peakOf` for a set of scans, a worker's share at a time (see lib/pool.js).
//
// A scan is one component render per frequency -- 396 of them for 200Hz-20kHz
// at 50Hz -- and the scans in a set share nothing, so they parallelise exactly.
// The scan stays exhaustive on purpose: see the note in string.js about what
// happened when this was a noise burst and a search for the loudest DFT bin.
import {parentPort, workerData} from 'worker_threads'
import {peakOf} from './driver.js'

const out = []

for (const {key, name, values, freqs, opts} of workerData.jobs)
  out.push({key, at: await peakOf(name, values, freqs, opts)})

parentPort.postMessage(out)
