// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Regression suite for the audio engine.
//
//   node test/run.js --save     record the current output as the baseline
//   node test/run.js            compare against the baseline
//
// The baseline is checked in (test/golden.json), so a change that alters what
// the engine produces has to say so out loud.
import {readFileSync, writeFileSync, existsSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, Engine, summarize} from './lib/harness.js'
import {ALL, SCRIPTS} from './lib/graphs.js'

const here   = dirname(fileURLToPath(import.meta.url))
const GOLDEN = join(here, 'golden.json')
const BLOCKS = 100
const save   = process.argv.includes('--save')

await installGlobals()

const results = {}
const errors  = []

for (const [name, build] of Object.entries(ALL)) {
  try {
    const e = new Engine()
    await e.load(build())
    results[name] = summarize(e.run(BLOCKS, SCRIPTS[name] ?? {}))

  } catch (err) {
    errors.push(`${name}: ${err.message}`)
    results[name] = {error: err.message}
  }
}

if (save) {
  writeFileSync(GOLDEN, JSON.stringify(results, null, 2) + '\n')
  console.log(`Recorded baseline for ${Object.keys(results).length} graphs`)
  for (const [n, r] of Object.entries(results))
    console.log(`  ${n.padEnd(12)} ${r.error ? 'ERROR ' + r.error
      : `peak ${r.peak.map(v => v.toFixed(4)).join('/')}  nan ${r.nan}`}`)
  process.exitCode = errors.length ? 1 : 0

} else if (!existsSync(GOLDEN)) {
  console.error('No baseline; run with --save first')
  process.exitCode = 1

} else {
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'))
  let failed = 0

  for (const [name, want] of Object.entries(golden)) {
    const got = results[name]

    if (!got) {console.log(`  ${name.padEnd(12)} MISSING`); failed++; continue}
    if (got.error) {console.log(`  ${name.padEnd(12)} ERROR ${got.error}`); failed++; continue}
    if (want.error) {console.log(`  ${name.padEnd(12)} was ERROR, now runs`); continue}

    const bad = []
    if (got.sum !== want.sum) bad.push(`checksum ${want.sum} -> ${got.sum}`)
    if (got.nan !== want.nan) bad.push(`nan ${want.nan} -> ${got.nan}`)

    for (let ch = 0; ch < want.peak.length; ch++) {
      const dp = Math.abs(got.peak[ch] - want.peak[ch])
      const dr = Math.abs(got.rms[ch]  - want.rms[ch])
      if (1e-9 < dp) bad.push(`ch${ch} peak ${want.peak[ch]} -> ${got.peak[ch]}`)
      if (1e-9 < dr) bad.push(`ch${ch} rms ${want.rms[ch]} -> ${got.rms[ch]}`)
    }

    if (bad.length) {
      console.log(`  ${name.padEnd(12)} CHANGED`)
      for (const b of bad) console.log(`      ${b}`)
      failed++

    } else console.log(`  ${name.padEnd(12)} ok   peak ` +
      `${got.peak.map(v => v.toFixed(4)).join('/')}`)
  }

  console.log(failed ? `\n${failed} graph(s) changed` : '\nall graphs unchanged')
  process.exitCode = failed ? 1 : 0
}
