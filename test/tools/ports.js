// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Scratch: list every component's real port names, via the registry so the
// algo/ circular imports resolve in a working order.
globalThis.sampleRate = 48000
const R = (await import('../.work/engine/ComponentRegistry.js')).default
const want = process.argv.slice(2)
for (const c of (want.length ? want : Object.keys(R))) {
  const cfg = R[c]?.config
  if (!cfg) {console.log(c, 'MISSING'); continue}
  const tags = (cfg.sink?' [sink]':'') + (cfg.collapse?' [collapse]':'') +
    (cfg.polySource?' [poly]':'')
  console.log(`${c.padEnd(16)} in: ${Object.entries(cfg.inputs||{})
    .map(([n,v])=>n+':'+(v.type||'signal')+(v.bypass?'(bp)':'')).join(' ')}`)
  console.log(`${''.padEnd(16)} out: ${Object.entries(cfg.outputs||{})
    .map(([n,v])=>n+':'+(v.type||'signal')).join(' ') || '(none)'}${tags}`)
}
