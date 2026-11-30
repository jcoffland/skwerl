// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Drives one component class directly, outside a graph: buffers are made here
// from the component's own config, so an impulse can be a single sample and a
// port added to the component needs no change here.  Used by the DSP tests that
// measure a component rather than compare a graph (verb.js, string.js).
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {dftMag} from './measure.js'

const here  = dirname(fileURLToPath(import.meta.url))
const work  = join(here, '..', '.work')
const BLOCK = 128
const CHS   = 2


// `values` sets a port's starting value, `audio` names the audio input `run()`
// feeds -- `exc` on a String, `audio` on everything else, and nothing at all on
// a component that makes its own sound -- and `out` the output it returns, which
// an oscillator calls `signal`.
//
// `active: false` runs with no voice sounding, which is a stopped transport.
//
// `config` is for a class whose port set is not its own declaration: a component
// with STRIPS holds one set of ports per strip it counts, and those are built
// from `config.data` rather than declared (see engine/strips.js, buildConfig).
// Without one the strip ports are simply absent and the component reads
// undefined off them.
export async function driver(name, values = {}, opts = {}) {
  const {voices = 1, rate = 48000, audio = 'audio', out: outPort = 'audio',
    config, active = true} = opts
  const {default: Klass} = await import(join(work, `audio/${name}.js`))

  const cfg = config ?? Klass.config
  const ctx = {
    rate, invRate: 1 / rate, nVoices: voices, frame: 0, time: 0, beat: 0,
    // `active: false` is a stopped transport: every port still has its value and
    // process() still runs, but no voice is sounding -- which is what a view has
    // to keep working through (see engine/VoicePlot.js, `ref`).
    voices: Array.from({length: voices},
      () => ({active, live: false, on: true})),
    update: () => {}, warn: () => {}, nextSeed: () => 12345,
  }

  const comp    = new Klass(ctx)
  const inputs  = {}
  const outputs = {}

  // How many blocks a voice of this type holds, from the engine's own table
  // rather than a copy here: audio is a channel pair, a note is four lanes,
  // and anything else is one (see engine/portTypes/).
  const {default: TYPES} = await import(join(work, 'engine/portTypes/index.js'))
  const {NOTE} = await import(join(work, 'engine/note.js'))
  const alloc = type => Array.from({length: voices}, () =>
    1 < (TYPES[type]?.lanes ?? 1)
      ? Array.from({length: TYPES[type].lanes}, () => new Float32Array(BLOCK))
      : new Float32Array(BLOCK))

  // A port with a range and no type of its own is a scalar, as getConfig makes
  // it: one value per voice, not a buffer.  Delay's `smooth` is one, and handed
  // a buffer it takes the whole array as its coefficient.
  const portType = spec => spec.type ??
    ((spec.min ?? spec.max ?? spec.default) == undefined ? 'signal' : 'scalar')

  for (const [port, spec] of Object.entries(cfg.inputs)) {
    const val  = values[port] ?? spec.default ?? 0
    const type = portType(spec)

    if (type == 'scalar') inputs[port] = new Float32Array(voices).fill(val)
    else if (type == 'enum') inputs[port] = val
    else {
      inputs[port] = alloc(type)
      // Only a single-block type has one value to start at; a pair or a set of
      // lanes is per channel, and `fill` on the outer array would replace them
      if ((TYPES[type]?.lanes ?? 1) == 1)
        for (const buf of inputs[port]) buf.fill(val)
    }
  }

  // A lane named in `values` where the class takes a bundle: same rule as
  // `set` below, so a test says `{freq: 440}` whichever shape the class has
  // -- and a note named is a note PLUGGED IN: a player with its note unwired
  // waits or free-runs without looking at the lanes (see PlayHead's callers)
  for (const [port, val] of Object.entries(values)) {
    if (cfg.inputs[port] || !inputs.note) continue
    const lane = NOTE.indexOf(port)
    if (lane < 0) continue

    for (const v of inputs.note) v[lane].fill(val)
    inputs.note.connected = true
  }

  for (const [port, spec] of Object.entries(cfg.outputs))
    outputs[port] = alloc(spec.type)

  return {
    comp, ctx, inputs, outputs,

    // A value on every voice, or on one.  A class that takes a bundle has no
    // port of its own for a lane, so a lane NAME means that lane of `note` --
    // `set('gate', 1)` reads the same on either shape.
    set(port, val, vo) {
      const lane = inputs[port] == undefined ? NOTE.indexOf(port) : -1

      const at = v => {
        if (0 <= lane) return inputs.note[v][lane].fill(val)
        const buf = inputs[port][v]
        if (Array.isArray(buf)) for (const ch of buf) ch.fill(val)
        else if (typeof buf == 'number') inputs[port][v] = val
        else buf.fill(val)
      }

      if (vo == undefined) for (let v = 0; v < voices; v++) at(v)
      else at(vo)
    },

    // `feed(ch, s, block, vo)` supplies the audio input, `onBlock(b)` runs
    // before each block for anything a test has to move while it plays.
    // Returns voice 0's output channels, concatenated.
    run(blocks, feed = () => 0, onBlock) {
      const out = Array.from({length: CHS},
        () => new Float32Array(blocks * BLOCK))

      for (let b = 0; b < blocks; b++) {
        onBlock?.(b)

        if (inputs[audio])
          for (let vo = 0; vo < voices; vo++)
            for (let ch = 0; ch < CHS; ch++)
              for (let s = 0; s < BLOCK; s++)
                inputs[audio][vo][ch][s] = feed(ch, s, b, vo)

        // The engine clears `live` every block and lets components reassert it
        for (const voice of ctx.voices) voice.live = false

        comp.process(inputs, outputs, ctx)

        for (let ch = 0; ch < CHS; ch++)
          out[ch].set(outputs[outPort][0][ch], b * BLOCK)
      }

      return out
    },
  }
}


// The gain a component applies at one frequency, in dB, measured with a SINE.
//
// Never with noise.  A noise-driven DFT bin is Rayleigh distributed: half a
// second at 100Hz holds fifty cycles, and one bin of that reads several dB off
// the real response.  That is enough to hide a 24dB notch completely, and
// enough to put a resonance peak an octave from where it is -- measured, a scan
// for the coil resonance landed on 5600Hz when the peak was at 11950, and it
// passed only because the seed in use happened to cooperate.  A sine is exact,
// and costs one run per point.
export async function response(name, values, freq, opts = {}) {
  const {blocks = 256, at = 8192, len = 16384, rate = 48000} = opts
  const d = await driver(name, values, opts)
  const w = 2 * Math.PI * freq / rate

  const out = d.run(blocks, (ch, s, b) => Math.sin(w * (b * BLOCK + s)))
  const ref = new Float32Array(blocks * BLOCK)
  for (let i = 0; i < ref.length; i++) ref[i] = Math.sin(w * i)

  return 20 * Math.log10(dftMag(out[0], at, len, freq, rate) /
    dftMag(ref, at, len, freq, rate) + 1e-30)
}


// Where a component's response peaks, scanned over `freqs`.  One sine per
// point, so what comes back is the peak and not the loudest noise bin.
export async function peakOf(name, values, freqs, opts = {}) {
  let best = freqs[0], top = -Infinity

  for (const f of freqs) {
    const m = await response(name, values, f, opts)
    if (top < m) {top = m; best = f}
  }

  return best
}
