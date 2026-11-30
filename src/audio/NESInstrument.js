// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// NES Instrument: plays an NES preset.  A key starts every layer of the
// preset on its channel -- pulse, triangle, noise or DMC -- with its step
// sequences and its effects, stepped once a frame as a sound driver does, and
// the layers sound through the chip's own mixer.  The presets are its banks.
// See docs/NES_Instrument.md.
//
// The key going up moves every sequence past its release point.  A layer
// whose volume sequence has none is cut there, as FamiTracker's note off
// does; with one, it plays its tail and ends a frame after the sequence does.

import {NesMix, Pulse, Triangle, Noise, Dmc, SLOT}
  from '../algo/nesChannels.js'
import {LayerState, fxFor} from '../algo/nesFx.js'
import {FRAME_HZ, MAX_LAYERS, SEQS, presetOf, blankPreset}
  from '../algo/nesInst.js'
import {CPU, FILTERS} from '../algo/apu.js'
import {bankOf, base64ToBytes} from '../algo/util.js'
import {GATE, FREQ, VEL, freqToNote} from '../engine/note.js'

const KNOBS = ['vibrato', 'glide', 'tremolo', 'bend']


export default class NESInstrument {
  constructor(ctx) {
    const nv = ctx.voices.length

    this.cps      = CPU * ctx.invRate         // CPU cycles a sample
    this.frame    = ctx.rate / FRAME_HZ       // samples a frame
    this.mix      = new NesMix(nv, ctx.rate)
    this.chans    = [new Pulse(nv), new Pulse(nv), new Triangle(nv),
      new Noise(nv), new Dmc(nv)]
    this.layers   = Array.from({length: nv},
      () => Array.from({length: MAX_LAYERS}, () => new LayerState))
    this.left     = new Float64Array(nv)      // samples to the next frame
    this.lastGate = new Float32Array(nv)
    this.inst     = new Int32Array(nv)        // the bank each voice plays
    this.lastNote = null                      // where a portamento starts
    this.knobs    = {}

    this.presets  = [blankPreset()]
    this.plan     = [this.planOf(this.presets[0])]
    this.shown    = 0
    this.wired    = false

    // Which bank is playing, and the step the last voice played of each
    // sequence of each layer
    this.msg      = new Float32Array(1 + MAX_LAYERS * SEQS.length)
    this.msgBytes = new Uint8Array(this.msg.buffer)
  }


  static get config() {
    return {
      inputs: {
        note: {type: 'note'},
        bank: {type: 'signal'},        // [0, 1] across the banks, per note

        // Over every layer's own effects: depth added, a speed that replaces
        vibrato: {type: 'signal', min: 0, max: 15, default: 0, format: 'int'},
        glide:   {type: 'signal', min: 0, max: 255, default: 0, format: 'int'},
        tremolo: {type: 'signal', min: 0, max: 15, default: 0, format: 'int'},
        bend:    {type: 'signal', min: -1, max: 1, default: 0},

        filter: {type: 'enum', choices: FILTERS, default: 'nes'},
      },

      outputs: {audio: {type: 'audio'}},

      state: {play: {}},

      data: {banks: [blankPreset()], bank: 0},
    }
  }


  // A preset's layers that are on, each with its place in the preset, the
  // slot and the channel it sounds on (the first pulse layer on pulse 1, a
  // second on pulse 2, whether the first is on or not) and a DMC layer's
  // sample as bytes
  planOf(preset) {
    let pulses = 0
    return preset.layers.map((layer, li) => {
      const slot = layer.target == 'pulse' ? pulses++ : SLOT[layer.target]
      return {layer, preset, li, slot, chan: this.chans[slot],
        bytes: layer.target == 'dmc' && base64ToBytes(layer.bytes)}
    }).filter(p => !p.layer.off)
  }


  onEdit(config) {
    const data   = config.data ?? {}
    this.presets = (data.banks?.length ? data.banks : [blankPreset()])
      .map(presetOf)
    this.plan    = this.presets.map(p => this.planOf(p))
    this.shown   = Math.min(this.presets.length - 1, Math.max(0, data.bank | 0))
  }


  update(config, ctx) {
    const vo  = ctx.lastVoice ?? 0
    const msg = this.msg

    msg[0] = this.wired ? this.inst[vo] : -1
    msg.fill(-1, 1)
    for (const p of this.planAt(vo)) {
      const L = this.layers[vo]?.[p.li]
      if (L?.on) for (let i = 0; i < SEQS.length; i++)
        msg[1 + p.li * SEQS.length + i] = L.st[i].at
    }

    ctx.update(config.state.play._index, this.msgBytes)
  }


  knobsAt(inputs, vo, s) {
    for (const k of KNOBS) this.knobs[k] = inputs[k][vo][s]
    return this.knobs
  }


  planAt(vo) {return this.plan[this.inst[vo]] ?? this.plan[0]}


  // A key: every layer of the voice's preset from the top, the slots it does
  // not use silenced
  start(vo, s, inputs, note) {
    const n = this.presets.length
    this.inst[vo] = this.wired ? bankOf(inputs.bank[vo][s], n) : this.shown
    const plan  = this.planAt(vo)
    const knobs = this.knobsAt(inputs, vo, s)
    const key   = freqToNote(note[FREQ][s])

    for (let slot = 0; slot < 5; slot++)
      if (!plan.some(p => p.slot == slot)) this.mix.set(vo, s, slot, 0)

    plan.forEach(p => this.layers[vo][p.li].start(p.layer, key,
      note[VEL][s], this.lastNote, fxFor(p.layer, knobs, p.preset)))
    this.lastNote = key
    this.left[vo] = 0
  }


  // The key up: past the release points; a looping DMC sample stops
  release(vo) {
    this.planAt(vo).forEach(p => {
      this.layers[vo][p.li].release(p.layer)
      if (p.layer.target == 'dmc' && p.chan.loop[vo]) p.chan.stop(vo)
    })
  }


  // One frame of every layer
  tick(vo, s, inputs, note) {
    const knobs = this.knobsAt(inputs, vo, s)
    const now   = freqToNote(note[FREQ][s])

    this.planAt(vo).forEach(p => {
      const L = this.layers[vo][p.li]
      if (L.on && L.done) L.on = false
      const regs = L.tick(p.layer, fxFor(p.layer, knobs, p.preset), now)
      const fire = L.fire
      L.fire = false

      if (p.layer.target != 'dmc') {
        if (fire) p.chan.trigger(vo, regs)
        return
      }

      // The DMC: its sample on any note, stopped by a cut, and the layer over
      // when the sample is
      if (fire) p.chan.trigger(vo, p.layer, p.bytes, this.mix, s, p.slot)
      else if (!L.on) p.chan.stop(vo)
      else if (!p.chan.playing(vo)) L.on = false
    })
  }


  process(inputs, outputs, ctx) {
    const cps = this.cps
    const mix = this.mix
    this.wired = !!inputs.bank?.connected

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const note   = inputs.note[vo]
      const layers = this.layers[vo]
      let lg = this.lastGate[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const gate = note[GATE][s]

        if (0 < gate && lg <= 0) this.start(vo, s, inputs, note)
        else if (gate <= 0 && 0 < lg) this.release(vo)
        lg = gate

        if (this.left[vo] <= 0) {
          this.tick(vo, s, inputs, note)
          this.left[vo] += this.frame
        }
        this.left[vo]--

        const plan = this.planAt(vo)
        for (let i = 0; i < plan.length; i++) {
          const p = plan[i]
          if (p.layer.target == 'dmc') p.chan.run(vo, s, cps, mix, p.slot)
          else p.chan.run(vo, s, cps, mix, p.slot, layers[p.li].regs)
        }
      }

      this.lastGate[vo] = lg
      if (this.planAt(vo).some(p => layers[p.li].on && !layers[p.li].looping))
        ctx.voices[vo].live = true

      mix.write(vo, inputs.filter, outputs.audio[vo])
    }
  }
}
