// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Graphs for the regression suite.  Between them they have to reach every path
// the engine has: each port type, a modulated port on each curve, a compound, a
// nested compound, a poly voice domain, a collapse node, a disabled component
// with and without a bypass, and an unwired input falling back to its value.
//
// No media: a sample or a wavetable would need MediaResolve and the main thread.

const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})


// Straight mono chain: osc -> filter -> out.  The baseline.
export const basic = () => ({
  components: {
    hz:  {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 220}}},
    ph:  {type: 'PhaseGen', x: 2, y: 0},
    ws:  {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'saw'}}},
    flt: {type: 'FilterSVF', x: 8, y: 0,
      inputs: {freq: {value: 2000}, res: {value: 1.5}}},
    out: {type: 'AudioOut', x: 12, y: 0},
  },
  connections: [
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'flt', 'audio'),
    con('flt', 'audio', 'out', 'audio'),
  ],
})


// Every modulation curve driven by a real LFO, so the port scaler runs its
// per-sample path on log, ratio and linear at once.
export const modulated = () => ({
  components: {
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 0, inputs: {freq: {value: 3}}},
    lfoP: {type: 'PhaseGen', x: 2, y: 0},
    lfo:  {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'sine'}}},
    hz:   {type: 'FreqKnob', x: 0, y: 4, inputs: {freq: {value: 165}}},
    ph:   {type: 'PhaseGen', x: 2, y: 4},
    ws:   {type: 'Waveshaper', x: 4, y: 4, inputs: {mode: {value: 'square'}}},
    // freq is scale:'log', res is scale:'log', both with a mod depth dialled in
    flt:  {type: 'FilterSVF', x: 8, y: 4, inputs: {
      freq: {value: 1200, mod: 0.6},
      res:  {value: 1.2,  mod: -0.35},
      gain: {value: 3,    mod: 0.25},     // linear
    }},
    // rate is scale:'ratio' -- the curve that used to be applied linearly
    sync: {type: 'SyncPhase', x: 0, y: 8, inputs: {rate: {value: 1, mod: 0.5}}},
    crv:  {type: 'Curve', x: 4, y: 8, inputs: {rate: {value: 1, mod: -0.4}}},
    mix:  {type: 'Mixer', x: 12, y: 4},
    out:  {type: 'AudioOut', x: 16, y: 4},
  },
  connections: [
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'flt', 'audio'),
    con('lfo', 'signal', 'flt', 'freq'),
    con('lfo', 'signal', 'flt', 'res'),
    con('lfo', 'signal', 'flt', 'gain'),
    con('lfo', 'signal', 'sync', 'rate'),
    con('lfo', 'signal', 'crv', 'rate'),
    con('flt', 'audio', 'mix', 'audio1'),
    con('mix', 'audio', 'out', 'audio'),
  ],
})


// Polyphonic: MIDI voices through an envelope, collapsed to mono, then a shared
// effect tail.  Exercises voice domains, the collapse node and cross-pool reads.
export const poly = () => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    env:  {type: 'ADSREnvelope', x: 12, y: 0,
      inputs: {attack: {value: 0.01}, decay: {value: 0.1},
        sustain: {value: 0.6}, release: {value: 0.2}}},
    flt:  {type: 'FilterSVF', x: 16, y: 0, inputs: {freq: {value: 3000}}},
    vsum: {type: 'VoiceSum', x: 20, y: 0},
    dly:  {type: 'Delay', x: 24, y: 0},
    out:  {type: 'AudioOut', x: 28, y: 0},
  },
  connections: [
    con('midi', 'note', 'ph', 'note'),
    con('midi', 'note', 'env', 'gate'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'env', 'audio'),
    con('env', 'audio', 'flt', 'audio'),
    con('flt', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'dly', 'audio'),
    con('dly', 'audio', 'out', 'audio'),
  ],
})


// A mono branch and a poly one meeting at a mixer, which is what a free-running
// pattern next to a played part looks like.  The mono side is one voice wide,
// so it reaches the mixer's voices by broadcast -- and the Audio Out summing
// them multiplied it by the number of keys held on the other branch.  The
// envelope sustains at zero, so past its decay only the mono side is left and
// its level is what the run measures (see test/voices.js).
export const mixed = () => ({
  components: {
    hz:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 220}}},
    ph:   {type: 'PhaseGen', x: 2, y: 0},
    ws:   {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'saw'}}},
    midi: {type: 'MIDIIn', x: 0, y: 6},
    ph2:  {type: 'PhaseGen', x: 2, y: 6},
    ws2:  {type: 'Waveshaper', x: 4, y: 6, inputs: {mode: {value: 'saw'}}},
    env:  {type: 'ADSREnvelope', x: 6, y: 6,
      inputs: {attack: {value: 0.001}, decay: {value: 0.02},
        sustain: {value: 0}, release: {value: 0.005}}},
    mix:  {type: 'Mixer', x: 10, y: 0},
    out:  {type: 'AudioOut', x: 14, y: 0},
  },
  connections: [
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'mix', 'audio1'),
    con('midi', 'note', 'ph2', 'note'),
    con('midi', 'note', 'env', 'gate'),
    con('ph2', 'phase', 'ws2', 'phase'),
    con('ws2', 'signal', 'env', 'audio'),
    con('env', 'audio', 'mix', 'audio2'),
    con('mix', 'audio', 'out', 'audio'),
  ],
})


// Wavetable unison, the engine's most expensive component: its cost is the
// product of lanes x channels x samples.  Both of its read paths run here --
// `wt` holds its index still and takes the morphed-cycle path, `wtm` has an
// LFO on the index and takes the general one -- and both channel cases, since
// `ph` leaves the stereo offset at zero (one shared pass) while `phs` does not.
// The built-in default table needs no media.
export const unison = () => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    phs:  {type: 'PhaseGen', x: 4, y: 6, inputs: {stereo: {value: 0.3}}},
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 12, inputs: {freq: {value: 0.7}}},
    lfoP: {type: 'PhaseGen', x: 4, y: 12},
    lfo:  {type: 'Waveshaper', x: 8, y: 12, inputs: {mode: {value: 'sine'}}},
    wt:   {type: 'Wavetable', x: 8, y: 0, inputs: {
      unison: {value: 7}, detune: {value: 18}, width: {value: 0.8},
      phspread: {value: 0.4}, index: {value: 0.35}}},
    wtm:  {type: 'Wavetable', x: 8, y: 6, inputs: {
      unison: {value: 3}, detune: {value: 40}, width: {value: 0.5},
      spread: {value: 'random'}, index: {value: 0.5, mod: 0.35}}},
    mix:  {type: 'Mixer', x: 14, y: 0},
    vsum: {type: 'VoiceSum', x: 18, y: 0},
    out:  {type: 'AudioOut', x: 22, y: 0},
  },
  connections: [
    con('midi', 'note', 'ph', 'note'),
    con('midi', 'note', 'phs', 'note'),
    con('midi', 'note', 'ph', 'note'),
    con('midi', 'note', 'phs', 'note'),
    con('midi', 'note', 'wt', 'gate'),
    con('midi', 'note', 'wtm', 'gate'),
    con('ph', 'phase', 'wt', 'phase'),
    con('phs', 'phase', 'wtm', 'phase'),
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('lfo', 'signal', 'wtm', 'index'),
    con('wt', 'signal', 'mix', 'audio1'),
    con('wtm', 'signal', 'mix', 'audio2'),
    con('mix', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ],
})


// A compound wrapping osc internals, plus a nested compound inside it, so the
// path-keyed leaf expansion and face-port resolution both run.
export const compound = () => ({
  components: {
    comp: {
      type: 'compound', name: 'Osc', cat: 'utility', x: 0, y: 0,
      width: 3, height: 2,
      inputs:  {freq: {type: 'signal', min: 20, max: 20000, scale: 'log',
        default: 440, value: 440}},
      outputs: {signal: {type: 'audio'}},
      ui: [
        {ui: 'port', input:  'freq',   ref: {id: 'ph', port: 'freq'}},
        {ui: 'port', output: 'signal', ref: {id: 'inner', port: 'signal'}},
      ],
      data: {
        graph: {
          components: {
            ph: {type: 'PhaseGen', x: 0, y: 0},
            inner: {
              type: 'compound', name: 'Shape', cat: 'utility', x: 4, y: 0,
              width: 2, height: 2,
              inputs:  {phase: {type: 'audio'}},
              outputs: {signal: {type: 'audio'}},
              ui: [
                {ui: 'port', input:  'phase',  ref: {id: 'ws', port: 'phase'}},
                {ui: 'port', output: 'signal', ref: {id: 'ws', port: 'signal'}},
              ],
              data: {graph: {
                components: {ws: {type: 'Waveshaper', x: 0, y: 0,
                  inputs: {mode: {value: 'triangle'}}}},
                connections: [],
              }},
            },
          },
          connections: [con('ph', 'phase', 'inner', 'phase')],
        },
      },
    },
    flt: {type: 'FilterSVF', x: 8, y: 0},
    out: {type: 'AudioOut', x: 12, y: 0},
  },
  connections: [
    con('comp', 'signal', 'flt', 'audio'),
    con('flt', 'audio', 'out', 'audio'),
  ],
})


// Disabled components, both kinds: `flt` has a bypass so audio passes straight
// through, `nz` has none so its output fills with the port's value.  Mixed with
// a live branch, so the result is audible and sensitive to either path.
export const disabled = () => ({
  components: {
    hz:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 180}}},
    ph:   {type: 'PhaseGen', x: 2, y: 0},
    ws:   {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'saw'}}},
    flt:  {type: 'FilterSVF', x: 8, y: 0, disabled: true},   // bypass: 'audio'
    shp:  {type: 'Shaper', x: 12, y: 0, inputs: {mix: {value: 0.8}}},
    nz:   {type: 'Noise', x: 8, y: 8, disabled: true},       // no bypass
    mix:  {type: 'Mixer', x: 16, y: 4},
    out:  {type: 'AudioOut', x: 20, y: 4},
  },
  connections: [
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'flt', 'audio'),
    con('flt', 'audio', 'shp', 'audio'),
    con('shp', 'audio', 'mix', 'audio0'),
    con('nz', 'audio', 'mix', 'audio1'),
    con('mix', 'audio', 'out', 'audio'),
  ],
})


// Cross-type port conversions, which is where _acc earns its keep:
// audio->audio, audio->signal, audio->scalar, signal->audio and scalar->scalar.
// Math is here for its auto ports too -- it takes the audio and stays audio,
// which is what the two conversions after it are (see test/math.js).
//
// Not covered, because it cannot happen: an enum input.  allocBuf returns
// nothing for an enum and AudioComponent.connect refuses a port with no buffer,
// so an enum can never be wired -- which makes _accEnum's scalar/signal/audio
// branches dead code.  No project or library in the repo has such a connection.
export const ports = () => ({
  components: {
    k:    {type: 'Constant', x: 0, y: 0, inputs: {value: {value: 0.7}}},
    hz:   {type: 'FreqKnob', x: 0, y: 2, inputs: {freq: {value: 240}}},
    ph:   {type: 'PhaseGen', x: 2, y: 4},
    ws:   {type: 'Waveshaper', x: 4, y: 4, inputs: {mode: {value: 'square'}}},
    nz:   {type: 'Noise', x: 0, y: 8},
    math: {type: 'Math', x: 4, y: 8, inputs: {y: {value: 0.5}}},
    rat:  {type: 'Ratio', x: 8, y: 8},
    mix:  {type: 'Mixer', x: 12, y: 4},
    out:  {type: 'AudioOut', x: 16, y: 4},
  },
  connections: [
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('k', 'value', 'ws', 'pw'),            // scalar -> scalar
    con('ws', 'signal', 'mix', 'audio0'),     // audio -> audio
    con('nz', 'audio', 'math', 'x'),          // audio -> audio
    con('math', 'signal', 'rat', 'signal'),   // audio -> signal
    con('math', 'signal', 'rat', 'numer'),    // audio -> scalar
    con('rat', 'signal', 'mix', 'audio1'),    // signal -> audio
    con('mix', 'audio', 'out', 'audio'),
  ],
})


// A compound whose face is edited while it runs: re-pointing an external port
// at a different inner leaf has to move the connection already made to it, which
// is the one thing face resolution cannot do by itself (see _rewire).
export const faceEdit = () => ({
  components: {
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 8, inputs: {freq: {value: 5}}},
    lfoP: {type: 'PhaseGen', x: 2, y: 8},
    lfo:  {type: 'Waveshaper', x: 4, y: 8, inputs: {mode: {value: 'sine'}}},
    comp: {
      type: 'compound', name: 'Two', cat: 'utility', x: 0, y: 0,
      width: 4, height: 2,
      inputs:  {drive: {type: 'signal', min: 0, max: 1, default: 0.5,
        value: 0.5}},
      outputs: {signal: {type: 'audio'}},
      ui: [
        // `drive` starts on wsA's pw; the edit re-points it at wsB's pw
        {ui: 'port', input:  'drive',  ref: {id: 'wsA', port: 'pw'}},
        {ui: 'port', output: 'signal', ref: {id: 'mix', port: 'audio'}},
      ],
      data: {
        graph: {
          // The two shapers must NOT be interchangeable, or swapping which one
          // is modulated would leave the mix identical and prove nothing.
          components: {
            hzA: {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 220}}},
            hzB: {type: 'FreqKnob', x: 0, y: 4, inputs: {freq: {value: 331}}},
            phA: {type: 'PhaseGen', x: 2, y: 0},
            phB: {type: 'PhaseGen', x: 2, y: 4},
            wsA: {type: 'Waveshaper', x: 4, y: 0,
              inputs: {mode: {value: 'square'}, pw: {value: 0.5, mod: 0.4}}},
            wsB: {type: 'Waveshaper', x: 4, y: 4,
              inputs: {mode: {value: 'square'}, pw: {value: 0.5, mod: 0.4}}},
            mix: {type: 'Mixer', x: 8, y: 0},
          },
          connections: [
            {srcID: 'hzA', srcPort: 'freq', dstID: 'phA', dstPort: 'note'},
            {srcID: 'hzB', srcPort: 'freq', dstID: 'phB', dstPort: 'note'},
            {srcID: 'phA', srcPort: 'phase', dstID: 'wsA', dstPort: 'phase'},
            {srcID: 'phB', srcPort: 'phase', dstID: 'wsB', dstPort: 'phase'},
            {srcID: 'wsA', srcPort: 'signal', dstID: 'mix', dstPort: 'audio0'},
            {srcID: 'wsB', srcPort: 'signal', dstID: 'mix', dstPort: 'audio1'},
          ],
        },
      },
    },
    out: {type: 'AudioOut', x: 12, y: 0},
  },
  connections: [
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('lfo', 'signal', 'comp', 'drive'),
    con('comp', 'signal', 'out', 'audio'),
  ],
})


// Big enough to spill past the arena's first chunk, and built up *while it is
// running* rather than loaded at once.  A chunk boundary must be invisible: the
// views handed out before it have to keep working, so the audio from the
// components added first must not change when a later one forces a new chunk.
export const bigGraph = () => {
  const g = {components: {}, connections: []}
  const add = (id, cfg) => g.components[id] =
    {inputs: {}, outputs: {}, state: {}, x: 0, y: 0, ...cfg}

  add('mix', {type: 'Mixer'})
  add('out', {type: 'AudioOut'})
  g.connections.push(con('mix', 'audio', 'out', 'audio'))

  // four voices' worth of chain, the rest added live by the script below
  for (let i = 0; i < 4; i++) {
    add(`hz${i}`, {type: 'FreqKnob', inputs: {freq: {value: 110 + i * 55}}})
    add(`ph${i}`, {type: 'PhaseGen'})
    add(`ws${i}`, {type: 'Waveshaper', inputs: {mode: {value: 'saw'}}})
    g.connections.push(
      con(`hz${i}`, 'freq', `ph${i}`, 'note'),
      con(`ph${i}`, 'phase', `ws${i}`, 'phase'),
      con(`ws${i}`, 'signal', 'mix', `audio${i}`))
  }

  return g
}


// Components added one at a time while the graph plays, enough of them to cross
// the arena's 1 MB chunk (~44 components) several times over.
export const GROW_SCRIPT = (() => {
  const script = {}
  for (let n = 0; n < 120; n++)
    script[2 + n] = e => {
      const id = `grow${n}`
      e.graph.command('add-comp', {id, config: {type: 'FilterSVF',
        inputs: {}, outputs: {}, state: {}, x: 0, y: 0}})
    }
  return script
})()


// The comb's `damp` input left at its default, which is meant to be exactly
// transparent -- so nothing here may darken, which is why the loop reads through
// the allpass interpolator and not the cubic.  `freq` is modulated so the slewed
// fractional read head runs too, not just the cached block-rate coefficient
// path: between whole samples is where the old integer delay stepped.
export const comb = () => ({
  components: {
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 6, inputs: {freq: {value: 1.3}}},
    lfoP: {type: 'PhaseGen', x: 4, y: 6},
    lfo:  {type: 'Waveshaper', x: 8, y: 6, inputs: {mode: {value: 'sine'}}},
    hz:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 110}}},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    cmb:  {type: 'CombFilter', x: 12, y: 0, inputs: {
      freq: {value: 320, mod: 0.4}, feed: {value: 0.8}, mix: {value: 0.7}}},
    out:  {type: 'AudioOut', x: 16, y: 0},
  },
  connections: [
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('lfo', 'signal', 'cmb', 'freq'),
    con('ws', 'signal', 'cmb', 'audio'),
    con('cmb', 'audio', 'out', 'audio'),
  ],
})


// Freeverb and the standalone allpass, with `size` modulated so the tank's
// slew-limited read heads move while it runs.
export const verb = () => ({
  components: {
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 6, inputs: {freq: {value: 0.4}}},
    lfoP: {type: 'PhaseGen', x: 4, y: 6},
    lfo:  {type: 'Waveshaper', x: 8, y: 6, inputs: {mode: {value: 'sine'}}},
    hz:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 165}}},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'square'}}},
    ap:   {type: 'Allpass', x: 12, y: 0, inputs: {
      time: {value: 12}, feed: {value: 0.6}}},
    fv:   {type: 'Freeverb', x: 16, y: 0, inputs: {
      size: {value: 1.2, mod: 0.5}, decay: {value: 0.9}, mix: {value: 0.6},
      pre: {value: 0.03}, mod: {value: 0.3}}},
    out:  {type: 'AudioOut', x: 20, y: 0},
  },
  connections: [
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'ap', 'audio'),
    con('lfo', 'signal', 'fv', 'size'),
    con('ap', 'audio', 'fv', 'audio'),
    con('fv', 'audio', 'out', 'audio'),
  ],
})


// The feedback delay network, with `size` modulated so its allpass-interpolated
// heads move while it runs, and `decay` on a curve the port scaler treats as log
export const fdn = () => ({
  components: {
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 6, inputs: {freq: {value: 0.6}}},
    lfoP: {type: 'PhaseGen', x: 4, y: 6},
    lfo:  {type: 'Waveshaper', x: 8, y: 6, inputs: {mode: {value: 'sine'}}},
    hz:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 147}}},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    rv:   {type: 'FDNReverb', x: 12, y: 0, inputs: {
      size: {value: 1.3, mod: 0.4}, decay: {value: 3}, damp: {value: 0.4},
      bass: {value: 1.6}, early: {value: 0.5}, mix: {value: 0.7},
      pre: {value: 0.04}, mod: {value: 0.4}}},
    out:  {type: 'AudioOut', x: 16, y: 0},
  },
  connections: [
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('lfo', 'signal', 'rv', 'size'),
    con('ws', 'signal', 'rv', 'audio'),
    con('rv', 'audio', 'out', 'audio'),
  ],
})


// The string model driven the way it is meant to be: a noise burst for a pluck,
// the note's own pitch in both the string and the pickup that follows it, and
// the pick position modulated so the injection point moves while it rings.
export const strings = () => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    lfoHz: {type: 'LowFreqKnob', x: 0, y: 8, inputs: {freq: {value: 0.7}}},
    lfoP: {type: 'PhaseGen', x: 4, y: 8},
    lfo:  {type: 'Waveshaper', x: 8, y: 8, inputs: {mode: {value: 'sine'}}},
    nz:   {type: 'Noise', x: 0, y: 4},
    env:  {type: 'ADSREnvelope', x: 4, y: 4,
      inputs: {attack: {value: 0.001}, decay: {value: 0.004},
        sustain: {value: 0}, release: {value: 0.004}}},
    str:  {type: 'StringModel', x: 10, y: 0, inputs: {
      decay: {value: 6}, bright: {value: 3500}, stiff: {value: 0.4},
      pos: {value: 0.15, mod: 0.4}, tension: {value: 0.3},
      detune: {value: 7}, couple: {value: 0.18}, symp: {value: 0.2}}},
    pu:   {type: 'Pickup', x: 16, y: 0, inputs: {
      pos: {value: 0.11}, tone: {value: 2600}, res: {value: 3},
      drive: {value: 0.35}}},
    vsum: {type: 'VoiceSum', x: 22, y: 0},
    out:  {type: 'AudioOut', x: 26, y: 0},
  },
  connections: [
    con('lfoHz', 'freq', 'lfoP', 'note'),
    con('lfoP', 'phase', 'lfo', 'phase'),
    con('lfo', 'signal', 'str', 'pos'),
    con('midi', 'note', 'env', 'gate'),
    con('midi', 'note', 'str', 'note'),
    con('midi', 'note', 'str', 'freq'),
    con('midi', 'note', 'pu', 'freq'),
    con('nz', 'audio', 'env', 'audio'),
    con('env', 'audio', 'str', 'exc'),
    con('str', 'audio', 'pu', 'audio'),
    con('pu', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ],
})


// The bowed string, driven the way it is meant to be: an envelope on the bow
// speed, which is what leans the bow in and lifts it off again, and a body in
// front of it.  Nothing is patched into it -- a bow makes its own tone -- so
// what this covers that `strings` cannot is a component whose only excitation
// is a control.
export const bowed = () => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    env:  {type: 'ADSREnvelope', x: 4, y: 4,
      inputs: {attack: {value: 0.08}, decay: {value: 0.2},
        sustain: {value: 0.8}, release: {value: 0.25}}},
    str:  {type: 'Bowed', x: 10, y: 0, inputs: {
      bow: {value: 0.1, mod: 1, modMode: 'scale'}, force: {value: 7},
      pos: {value: 0.11, mod: 0.3}, decay: {value: 3}, symp: {value: 0.03},
      bright: {value: 9000}, noise: {value: 0.3}, mute: {value: 0.5}}},
    bdy:  {type: 'Body', x: 16, y: 0, inputs: {
      size: {value: 1.2}, air: {value: 10}, wood: {value: 12},
      hill: {value: 6}, lo: {value: -12}, damp: {value: 0.4}}},
    vsum: {type: 'VoiceSum', x: 20, y: 0},
    // After the collapse, which is where it belongs: an instrument has one set
    // of open strings however many notes are being played on it
    opn:  {type: 'OpenStrings', x: 24, y: 0, inputs: {
      set: {value: 'cello'}, couple: {value: 0.06}, decay: {value: 14},
      bright: {value: 5000}}},
    out:  {type: 'AudioOut', x: 28, y: 0},
  },
  connections: [
    con('midi', 'note', 'env', 'gate'),
    con('midi', 'note', 'str', 'note'),
    con('midi', 'note', 'str', 'freq'),
    con('env', 'env', 'str', 'bow'),
    con('str', 'audio', 'bdy', 'audio'),
    con('bdy', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'opn', 'audio'),
    con('opn', 'audio', 'out', 'audio'),
  ],
})


// A declicker on a mono chain, with its width moved while it runs.  Width sizes
// the lookahead, so moving it re-primes the delay line -- the one component here
// whose latency is not constant, and the reason it is in this suite at all.
export const declick = () => ({
  components: {
    hz:  {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 220}}},
    ph:  {type: 'PhaseGen', x: 2, y: 0},
    ws:  {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'saw'}}},
    dc:  {type: 'DeClick', x: 8, y: 0},
    out: {type: 'AudioOut', x: 12, y: 0},
  },
  connections: [
    con('hz', 'freq', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'dc', 'audio'),
    con('dc', 'audio', 'out', 'audio'),
  ],
})


export const ALL = {basic, modulated, poly, mixed, unison, compound, disabled,
  ports, faceEdit, bigGraph, comb, verb, fdn, strings, bowed, declick}


// What each graph gets driven with.  Notes exercise the voice lifecycle;
// knob moves exercise cache invalidation in the port scaler.
export const SCRIPTS = {
  declick: {
    20: e => e.setValue('dc', 'thresh', 9),
    40: e => e.setValue('dc', 'width', 0.02),    // 0.15ms -> 20ms of lookahead
    70: e => e.setValue('dc', 'width', 0.00015),
  },
  mixed: {
    5:  e => {e.noteOn(60); e.noteOn(64)},
    50: e => e.noteOn(67),
    70: e => e.noteOff(60),
  },
  poly: {
    2:  e => {e.noteOn(60); e.noteOn(64)},
    10: e => e.noteOn(67),
    40: e => e.noteOff(64),
    60: e => {e.noteOff(60); e.noteOff(67)},
    70: e => e.noteOn(72),
  },
  // The index moves between blocks but not within one, so the morph cache is
  // invalidated and rebuilt while the fast path stays in use
  unison: {
    2:  e => {e.noteOn(48); e.noteOn(55)},
    30: e => e.setValue('wt', 'index', 0.62),
    40: e => e.noteOn(64),
    55: e => e.setValue('wt', 'unison', 15),
    70: e => e.noteOff(55),
  },
  modulated: {
    20: e => e.setValue('flt', 'freq', 4000),
    45: e => e.setValue('flt', 'res', 3),
    70: e => e.setValue('sync', 'rate', 2),
  },
  basic: {
    30: e => e.setValue('flt', 'freq', 800),
  },
  comb: {
    30: e => e.setValue('cmb', 'feed', 0.95),
    60: e => e.setValue('cmb', 'freq', 900),
  },
  fdn: {
    20: e => e.setValue('rv', 'decay', 12),
    45: e => e.setValue('rv', 'freeze', 1),
    70: e => e.setValue('rv', 'freeze', 0),
    90: e => e.setValue('rv', 'bass', 3),
  },
  // A chord, then a release, then a second note on a voice that has just been
  // freed -- which is what makes a string decide whether to start clean
  strings: {
    2:  e => {e.noteOn(40); e.noteOn(47)},
    20: e => e.noteOn(52),
    45: e => e.noteOff(47),
    55: e => e.setValue('str', 'stiff', 0.9),
    70: e => {e.noteOff(40); e.noteOn(47)},
    85: e => e.setValue('pu', 'drive', 0.8),
  },
  // A chord under one bow, then the bow lifted off two of them while the third
  // is still being drawn -- which is what makes the model decide between
  // ringing on and being muted by its own bow
  bowed: {
    2:  e => {e.noteOn(36); e.noteOn(48)},
    25: e => e.noteOn(55),
    45: e => {e.setValue('str', 'force', 1); e.setValue('str', 'symp', 0.08)},
    60: e => e.noteOff(48),
    75: e => {e.noteOff(36); e.setValue('bdy', 'size', 0.6)},
    90: e => {e.setValue('str', 'pos', 0.04); e.setValue('opn', 'tune', 2)},
  },
  verb: {
    25: e => e.setValue('fv', 'decay', 0.98),
    50: e => e.setValue('fv', 'freeze', 1),
    75: e => e.setValue('fv', 'freeze', 0),
    90: e => e.setValue('fv', 'width', 0),
  },
}
