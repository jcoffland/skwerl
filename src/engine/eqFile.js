// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {bandCount} from '../algo/eqBands.js'
import {clamp}     from './portScale.js'

// What an EQ IS, as a plain object: the three globals and a row per band.  One
// shape for all three ways of moving a setting around -- a `.skwerl-eq` file
// (see mediaSave.js), a built-in preset (see ui/eqPresets.js), and the
// clipboard -- so a preset is a file that happens to ship with the app.
//
// The EQ keeps its settings in PORT VALUES rather than in `config.data`, which
// is why none of the media mixins fit it: what is saved here is read off the
// ports and put back with `set-value`, not patched into a data subtree.

export const FORMAT = 1

// `basis` is the whole EQ's and `dom` is per band, so they go in with their
// own kind.  Without them a saved setting lost the half of itself that made it
// worth saving: an air shelf on the side came back as a plain stereo shelf,
// doing something the setting never did.
//
// The FORMAT does not move for this.  A file written before domains existed
// mentions neither, and everything lands over the component's own defaults
// (see ui/eqApply.js, eqOver) -- so an old file comes back on the pair, in the
// L/R basis, which is what it meant when it was written.
const GLOBAL = ['trim', 'mix', 'shift', 'basis']
const BAND   = ['type', 'dom', 'freq', 'res', 'gain']


// Read out of a component's ports.  As many bands as the component HAS, which
// is not always eight (see audio/EQ4.js) -- a file is a list of bands and says
// how long it is by being one.
export function eqSnapshot(comp) {
  const out = {eq: FORMAT}

  for (const port of GLOBAL) out[port] = comp?.inputs?.[port]?.value

  out.bands = Array.from({length: bandCount(comp?.inputs)}, (_, i) => {
    const band = {}
    for (const key of BAND) band[key] = comp?.inputs?.[`${key}${i}`]?.value
    return band
  })

  return out
}


// ...and back: the `[port, value]` pairs a settings object comes to on `comp`.
//
// Nothing is guessed at.  A file may hold more bands than this component has or
// fewer, a port it does not have, or a filter type it has never heard of, and
// every one of those leaves the port where it is rather than landing a value
// the port cannot hold.  Numbers are clamped to the port's own range, so a
// hand-edited file cannot put a knob past its end.
export function eqPorts(settings, comp) {
  const out = []

  const put = (port, value) => {
    const cfg = comp?.inputs?.[port]
    if (!cfg || value == undefined) return

    if (cfg.type == 'enum') {
      if (cfg.choices?.includes(value)) out.push([port, value])

    } else if (Number.isFinite(+value)) out.push([port, clamp(cfg, +value)])
  }

  for (const port of GLOBAL) put(port, settings?.[port])

  const bands = Array.isArray(settings?.bands) ? settings.bands : []
  bands.forEach((band, i) => {
    for (const key of BAND) put(`${key}${i}`, band?.[key])
  })

  return out
}


// One settings object over another, band by band: what `over` says wins and
// everything else is the base's.
//
// Which is what lets a preset state only what it CHANGES and still land as a
// COMPLETE setting.  A band a preset switches `off` says nothing about its
// frequency, and without this it would keep whatever the last setting left
// there -- so switching that band back on afterwards landed somewhere nobody
// chose.  Over `eqDefaults` the answer is always the class's own default.
//
// The BASE decides how many bands come out, which is what lands an eight-band
// setting on a four-band EQ: the bands it has, and the rest of the file dropped
// rather than written to ports that are not there.
export function eqMerge(base, over) {
  const out = {...base, ...over}

  out.bands = (base?.bands ?? []).map((band, i) =>
    ({...band, ...(over?.bands?.[i] ?? {})}))

  return out
}


// Every port an EQ holds back at its default, which is what the Flat preset is
// built from -- so "flat" is the class's own idea of flat and not a copy of it
// that can fall behind
export function eqDefaults(comp) {
  const out = {eq: FORMAT}

  for (const port of GLOBAL) out[port] = comp?.inputs?.[port]?.default

  out.bands = Array.from({length: bandCount(comp?.inputs)}, (_, i) => {
    const band = {}
    for (const key of BAND)
      band[key] = comp?.inputs?.[`${key}${i}`]?.default
    return band
  })

  return out
}
