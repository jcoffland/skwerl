// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One layer of an NES preset, playing one note: what FamiTracker's channel
// handler does each frame -- the effects, then the instrument's sequences --
// down to the registers a channel reads (see algo/nesChannels.js).  In
// FamiTracker's order and arithmetic (Dn-FamiTracker's CChannelHandler and
// CSeqInstHandler).  See docs/NES_Instrument.md.

import {pulsePeriod, triPeriod} from './apu.js'
import {SEQS, REST, SeqState} from './nesInst.js'

const VOL = 0, ARP = 1, PITCH = 2, HIPITCH = 3, DUTY = 4

const clamp = (x, lo, hi) => x < lo ? lo : hi < x ? hi : x


// FamiTracker's vibrato table ("new" style): a quarter sine a depth, 16 steps
const DEPTH = [1, 1.5, 2.5, 4, 5, 7, 10, 12, 14, 17, 22, 30, 44, 64, 96, 128]
const TABLE = new Int16Array(256)
for (let i = 0; i < 16; i++)
  for (let j = 0; j < 16; j++)
    TABLE[i * 16 + j] = Math.trunc(Math.sin(j / 16 * (3.1415 / 2)) * DEPTH[i])

// The offset a 64-step phase gives, at depth `d` (0-15): a whole sine
export function vibrato(phase, d) {
  const b = d << 4, q = phase >> 4, j = phase & 15
  if (q == 0) return TABLE[b + j]
  if (q == 1) return TABLE[b + 15 - j]
  if (q == 2) return -TABLE[b + j]
  return -TABLE[b + 15 - j]
}

// ...and the volume tremolo takes off: half a sine at half the rate, halved
export function tremolo(phase, d) {
  const p = phase >> 1, b = d << 4
  if ((p & 0xf0) == 0) return TABLE[b + p] >> 1
  return TABLE[b + 15 - (p - 16)] >> 1
}


// A note's period on a channel: the timer period on a pulse or the triangle;
// on the noise, FamiTracker's note number (C-0 is 0, MIDI's 12), whose low 4
// bits pick the rate
export const periodOf = (target, note) => target == 'noise'
  ? Math.round(note) - 12
  : (target == 'triangle' ? triPeriod : pulsePeriod)(
    440 * 2 ** ((note - 69) / 12))


// A layer's effects as numbers for one frame: the preset's, with the face
// knobs over them where they apply, and how its preset meets velocity and
// releases (see nesInst.VOLUME_MODES)
export function fxFor(layer, knobs = {}, preset = null) {
  const fx = {}
  for (const e of layer.fx ?? []) fx[e.type] = e
  const t = layer.target
  const pitched = t == 'pulse' || t == 'triangle'
  const loud    = t == 'pulse' || t == 'noise'
  const k = (name, max) => clamp(Math.round(knobs[name] ?? 0), 0, max)

  const depth = (e, knob) => Math.min(15, (e?.y ?? 0) + k(knob, 15))
  const vibDepth  = pitched ? depth(fx.vibrato, 'vibrato') : 0
  const tremDepth = loud ? depth(fx.tremolo, 'tremolo') : 0

  return {
    arp:       fx.arp ? [fx.arp.x, fx.arp.y] : null,
    porta:     pitched ? k('glide', 255) || fx.porta?.x || 0 : 0,
    slide:     (fx['slide-down']?.x ?? 0) - (fx['slide-up']?.x ?? 0),
    vibSpeed:  vibDepth ? fx.vibrato?.x ?? 6 : 0,
    vibDepth,
    tremSpeed: tremDepth ? fx.tremolo?.x ?? 6 : 0,
    tremDepth,
    volSlide:  fx['vol-slide'] ?? null,
    fine:      fx.fine?.x ?? 0x80,
    duty:      fx.duty?.x ?? REST.duty,
    cut:       fx.cut ? fx.cut.x : -1,
    delay:     fx.delay?.x ?? 0,
    sweep:     fx['sweep-up'] ?? fx['sweep-down'] ?? null,
    sweepUp:   !!fx['sweep-up'],
    bend:      pitched ? clamp(knobs.bend ?? 0, -1, 1) : 0,
    volume:    preset?.volume ?? 'scale',
    fade:      preset?.fade ?? 0,
    floor:     preset?.floor ?? 1,
  }
}


export class LayerState {
  constructor() {
    this.st   = SEQS.map(() => new SeqState)
    this.on   = false        // sounding
    this.fire = false        // started: a channel restarts on it, then clears
    this.regs = {period: 0, vol: 0, duty: 0, on: false, shift: 0, div: 0,
      up: false, rate: 0, mode: 0}
  }


  // A note: everything from the top, after its delay where it has one --
  // FamiTracker's counter, x frames of nothing, -1 when none is running.
  // `from` is the note portamento glides from, or null.
  start(layer, note, vel, from, fx) {
    this.args = [layer, note, vel, from, fx]
    this.wait = fx.delay || -1
    this.on   = false
    if (this.wait < 0) this.begin()
  }


  begin() {
    const [layer, note, vel, from, fx] = this.args
    const t = layer.target

    this.note     = note
    this.rel      = 0
    this.released = false
    // FamiTracker's channel volume, in eighths; a note that is played at all
    // is at least 1
    this.chanVol  = (0 < vel ? Math.max(1, Math.round(clamp(vel, 0, 1) * 15))
      : 0) << 3
    this.vibPhase = this.tremPhase = this.arpState = 0
    this.faded    = this.fadeIn = 0
    this.cutIn    = 0 <= fx.cut ? fx.cut + 1 : 0
    this.instVol  = REST.vol
    this.duty     = fx.duty
    this.period   = periodOf(t, note)
    this.portaTo  = 0

    if (fx.porta && from != null) {
      this.portaTo = this.period
      this.period  = periodOf(t, from)
    }

    for (const s of this.st) s.reset()
    this.on   = true
    this.fire = true
  }


  // The key went up: every sequence past its release point -- or, where the
  // volume has none, the note cut, as FamiTracker's note off does.  With a
  // fade the volume runs on instead, as if held, and fades.
  release(layer) {
    if (!this.on) {
      this.wait = -1
      return
    }

    this.released = true
    if (layer.target == 'dmc') return

    const fade = this.args[4].fade
    if (fade) this.fadeIn = fade
    else if (!(0 <= layer.vol?.release && layer.vol.steps.length)) {
      this.on = false
      return
    }

    SEQS.forEach((name, i) => layer[name] && !(fade && i == VOL) &&
      this.st[i].release(layer[name]))
  }


  // One frame, `fx` being this frame's effects and `now` the note's pitch now
  // (a bend on the input), into `regs`
  tick(layer, fx, now) {
    const r = this.regs
    const t = layer.target

    if (0 <= this.wait && !this.wait--) this.begin()
    if (this.cutIn && !--this.cutIn) this.on = false
    if (!this.on || t == 'dmc') {
      r.on = this.on
      return r
    }

    // Volume slide, in eighths of a step
    if (fx.volSlide) {
      this.chanVol = Math.max(0, this.chanVol - fx.volSlide.y)
      this.chanVol = Math.min(0x7f, this.chanVol + fx.volSlide.x)
    }
    this.vibPhase  = (this.vibPhase + fx.vibSpeed) & 63
    this.tremPhase = (this.tremPhase + fx.tremSpeed) & 63

    const trig = n => periodOf(t, n)
    const base = () => this.note + this.rel

    // The effects on the period
    if (fx.arp && (fx.arp[0] || fx.arp[1])) {
      const [x, y] = fx.arp
      if (this.arpState == 0) this.period = trig(base())
      else if (this.arpState == 1) {
        this.period = trig(base() + x)
        if (!y) this.arpState++
      }
      else this.period = trig(base() + y)
      this.arpState = (this.arpState + 1) % 3
    }

    if (fx.porta && this.portaTo) {
      const step = this.period < this.portaTo ? fx.porta : -fx.porta
      this.period += step
      if (0 < step ? this.portaTo <= this.period : this.period <= this.portaTo)
        this.period = this.portaTo
    }
    this.period += fx.slide

    this.sequences(layer)

    // Out: vibrato, fine pitch and bend on the period; the volume
    const bend = fx.bend ? trig(now + fx.bend + this.rel) - trig(now + this.rel)
      : 0
    const drift = t == 'noise' ? 0 : trig(now + this.rel) - trig(base())
    const period = this.period + drift + bend +
      (fx.vibDepth ? vibrato(this.vibPhase, fx.vibDepth) : 0) -
      (0x80 - fx.fine)

    // A fade takes a step off every `fade` frames
    if (this.fadeIn && !--this.fadeIn) {
      this.faded++
      this.fadeIn = fx.fade
    }

    // The velocity: scaling the volume, as FamiTracker; holding its first
    // step under it and stepping down from there (Capcom); or taken off it
    // (Konami).  No lower than the preset's floor while the envelope sounds.
    // A fade ends the note once it has taken the envelope to nothing, or
    // the volume to silence -- whatever the floor, or a held envelope would
    // sound at 1 for ever.
    const cv  = this.chanVol >> 3
    const v   = this.instVol - this.faded
    const top = layer.vol?.steps[0] ?? REST.vol
    const got = fx.volume == 'cap' ? v - Math.max(0, top - cv)
      : fx.volume == 'subtract' ? v - (15 - cv)
      : Math.floor(v * cv / 15)
    let vol = this.instVol <= 0 || !cv ? 0 : Math.max(fx.floor, got)
    if (this.released && fx.fade && (v <= 0 || vol <= 0)) {
      this.on = false
      vol = 0
    }
    if (fx.tremDepth) vol -= tremolo(this.tremPhase, fx.tremDepth)

    r.vol    = clamp(vol, 0, 15)
    r.duty   = this.duty & 3
    r.mode   = this.duty & 1
    r.period = clamp(period, 0, 0x7ff)
    r.rate   = (period & 15) ^ 15
    r.shift  = fx.sweep?.y ?? 0
    r.div    = fx.sweep?.x ?? 0
    r.up     = fx.sweepUp
    r.on     = t != 'triangle' || 0 < r.vol
    return r
  }


  // The instrument's sequences, a step each, as CSeqInstHandler plays them
  sequences(layer) {
    const st   = this.st
    const t    = layer.target
    const trig = n => periodOf(t, n)
    const mode = layer.arp?.mode
    const base = () => this.note + this.rel

    // A fixed arpeggio that ended last frame goes back to the note, once
    if (mode == 'fixed' && st[ARP].fresh) this.period = trig(base())
    st[ARP].fresh = false

    for (let i = 0; i < SEQS.length; i++) {
      const seq = layer[SEQS[i]]
      if (!seq?.steps.length || st[i].ended) continue
      // a fading volume runs on as if the key were down
      const v = st[i].tick(seq, this.released && !(i == VOL && this.fadeIn))

      if (i == VOL) this.instVol = v
      else if (i == ARP) {
        if (mode == 'fixed') this.period = trig(v)
        else {
          if (mode == 'relative') this.rel += v
          this.period = trig(base() + (mode == 'relative' ? 0 : v))
        }
      }
      else if (i == PITCH) {
        if (seq.mode == 'absolute') this.period = trig(base()) + v
        else this.period += v
      }
      else if (i == HIPITCH) this.period += v << 4
      else this.duty = v
    }
  }


  // The note has ended: released, and its volume sequence done a frame ago
  // -- unless it is fading, which ends it at silence.  A tail that loops
  // never ends by itself, so it does not hold its voice.
  get done() {return this.released && !this.fadeIn && this.st[VOL].ended}
  get looping() {return this.st[VOL].wrapped}
}
