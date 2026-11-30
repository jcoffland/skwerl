// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Independent jobs across worker threads, for a test whose work is many whole
// renders in ONE file.
//
// The runner already runs the 80 test files in parallel, so nothing here is
// about the suite: it is about the long pole inside a single file.  string.js
// runs six 396-render frequency scans, and file-level parallelism cannot touch
// that because it is all one process.
//
// Jobs are dealt round robin and each worker returns its own results paired
// with the job that produced them, so the caller does not depend on the order
// they come back in.
import {Worker} from 'worker_threads'

export function mapWorkers(url, setup, jobs, width = 6) {
  const n = Math.max(1, Math.min(width, jobs.length))
  if (!jobs.length) return Promise.resolve([])

  const slices = Array.from({length: n},
    (_, i) => jobs.filter((_, j) => j % n == i))

  return Promise.all(slices.map(slice => new Promise((res, rej) => {
    const w = new Worker(url, {workerData: {setup, jobs: slice}})

    w.on('message', m => {res(m); w.terminate()})
    w.on('error', rej)
    w.on('exit', code => code && rej(new Error(`worker exited ${code}`)))
  }))).then(all => all.flat())
}
