// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {padMode, controlID} from './pad.js'


// ~60Hz.  setInterval and not requestAnimationFrame: rAF stops in a hidden tab
// and the audio does not, so a pad driving a filter would go dead the moment
// the window was covered.
const POLL_MS = 16

const DEAD   = 0.12    // radial deadzone, on the stick PAIR
const EPS    = 0.002   // smallest move worth reporting
const START  = 0.25    // deviation that opens a learn window
const WINDOW = 300     // ms of it, once something has moved

const clamp01 = v => Math.max(0, Math.min(1, v))


class PadMapping {
  constructor(id, mode, cb, handler) {
    this.id      = id
    this.mode    = mode
    this.cb      = cb
    this.handler = handler
    this.value   = 0
    this.sens    = 0.01
    this.raw     = undefined    // position last acted on, abs and bi
  }


  get state() {return {id: this.id, mode: this.mode, sens: this.sens}}


  // Fed every poll, moved or not: a relative mode integrates the deflection, so
  // a stick held over goes on turning the knob while nothing new arrives.
  update(raw) {
    let value = this.value

    // A position is news only when it moves.  Re-read every poll, a pad at rest
    // would take the port back from anything else that set it.
    if (this.mode != 'rel') {
      if (this.raw == undefined) this.raw = raw
      if (Math.abs(raw - this.raw) < EPS) return
      this.raw = raw
    }

    switch (this.mode) {
    case 'abs': value = clamp01(raw);            break
    case 'bi':  value = clamp01((raw + 1) / 2);  break
    case 'rel': value = clamp01(value + raw * this.sens); break
    }

    // An axis is a float, so `!=` is not the guard a 7-bit CC could get away
    // with: a stick resting a hair off zero would report a move every tick and
    // leave one undo step per second behind it.
    if (EPS <= Math.abs(value - this.value)) this.cb(this.value = value)
  }


  set(value) {this.value = value}
  unmap() {this.handler.unmap(this.id, this.cb)}
  matches(state) {return JSON.stringify(this.state) == JSON.stringify(state)}
}


// Live gamepad input, beside MIDIHandler and shaped like it: `map` binds a
// control to a callback, `learn` waits for one to be moved, and `on('control')`
// reports what moved for the mapping panel to draw.
//
// The Gamepad API is a POLLING api -- there is no event for a stick -- and it
// is main-thread only, so this sits with the engine and drives the worker by
// message index, exactly as MIDI does.
export default class GamepadHandler {
  constructor() {
    this.timer     = null
    this.values    = new Map()    // control id -> value, this poll
    this.detected  = new Map()    // control id -> mode
    this.mapped    = new Map()    // control id -> Map(cb -> PadMapping)
    this.names     = new Map()    // device id -> friendly name
    this.std       = new Map()    // device id -> follows the standard mapping
    this.listeners = {control: new Set()}
    this.armed     = null         // pending learn, see learn() below
    this.lastMoved = null
    this.onChange  = () => this.sync()
  }


  // Nothing appears until the user presses a button on the pad -- the browser
  // hides a controller behind a gesture ON THE DEVICE, so an empty list is not
  // an answer about whether one is plugged in.  Which is also why polling can
  // be event-driven: there is nothing to see until this fires.
  init() {
    window.addEventListener('gamepadconnected', this.onChange)
    window.addEventListener('gamepaddisconnected', this.onChange)
    this.sync()
  }


  close() {
    window.removeEventListener('gamepadconnected', this.onChange)
    window.removeEventListener('gamepaddisconnected', this.onChange)
    this.stop()
    this.values.clear()
    this.mapped.clear()
    this.listeners.control.clear()
  }


  get pads() {
    return [...(navigator.getGamepads?.() ?? [])].filter(Boolean)
  }


  // Poll only while there is something to poll: with no pad connected this
  // costs nothing at all.
  sync() {
    const pads = this.pads

    for (const pad of pads) {
      this.names.set(pad.id, pad.id.replace(/\s*\(.*\)\s*$/, ''))
      this.std.set(pad.id, pad.mapping == 'standard')
    }

    if (pads.length && !this.timer)
      this.timer = setInterval(() => this.poll(), POLL_MS)
    else if (!pads.length) this.stop()
  }


  stop() {
    clearInterval(this.timer)
    this.timer = null
  }


  get devices() {
    return [...this.names].map(([id, label]) => ({id, label}))
  }


  poll() {
    const pads = this.pads
    if (!pads.length) return this.stop()

    for (const pad of pads) this.read(pad)

    for (const [id, set] of this.mapped) {
      const v = this.values.get(id)
      if (v != undefined) for (const m of set.values()) m.update(v)
    }

    this.watch()
  }


  read(pad) {
    const axes = this.deadzone(pad.axes)

    for (let i = 0; i < axes.length; i++)
      this.sample(pad, 'ax', i, axes[i])

    for (let i = 0; i < pad.buttons.length; i++)
      this.sample(pad, 'btn', i, pad.buttons[i].value)
  }


  // A stick rests off centre, so a zone around zero, per axis, and what is left
  // rescaled to the full travel so there is no step at the edge of it.
  //
  // PER AXIS and not radial, which is the other way a stick is usually read.
  // Radial keeps the direction of a diagonal, which is what a stick aiming or
  // steering wants -- and it holds the whole vector, so a stick pushed hard
  // right and a touch up leaves that touch in.  Here the two axes drive two
  // unrelated things, and moving one of them without the other is what a person
  // is trying to do (which is hard enough on a stick already, see learn).  So a
  // small deflection is nothing rather than a little of something.
  deadzone(axes) {
    return [...axes].map(v => {
      const m = Math.abs(v)
      return m <= DEAD ? 0
        : Math.sign(v) * Math.min(1, (m - DEAD) / (1 - DEAD))
    })
  }


  // Two pads of one model carry the same `Gamepad.id`, so they share a control
  // id and drive the same mapping.  `index` would tell them apart and is slot
  // order, which changes when they are plugged in the other way round -- and a
  // saved mapping that moves to another knob on a reconnect is worse than two
  // pads that agree.
  sample(pad, kind, index, v) {
    const id    = controlID(pad.id, kind, index)
    const old   = this.values.get(id)
    const first = old == undefined

    this.values.set(id, v)
    if (!this.detected.has(id)) this.detected.set(id, padMode(kind))

    if (first || Math.abs(v - old) < EPS) return

    const mode = this.detected.get(id)
    this.lastMoved = {id, mode}
    this.listeners.control.forEach(cb => cb(id, mode, v))
  }


  // Arm learn: the biggest mover over a short window binds to `callback`.
  //
  // A joystick is two axes and there is no moving one of them alone, so binding
  // whatever moves first binds one of the pair at random.  Every control is
  // watched from a baseline instead and the furthest travelled wins.
  //
  // PEAK deviation from that baseline, not accumulated travel: a noisy stick at
  // rest sums a great deal of travel over 300ms and would beat a real button
  // press.  Deviation and not position, so an axis and a button compare
  // directly -- either can move 1 from where it was resting.
  learn(callback, onBound) {
    if (this.armed) this.armed.onBound?.(null)
    this.armed = {callback, onBound, base: new Map(this.values),
      peak: new Map(), t0: 0}
  }


  cancelLearn() {this.armed = null}


  watch() {
    const w = this.armed
    if (!w) return

    for (const [id, v] of this.values) {
      const d = Math.min(1, Math.abs(v - (w.base.get(id) ?? 0)))

      if ((w.peak.get(id) ?? 0) < d) w.peak.set(id, d)
      if (!w.t0 && START <= d) w.t0 = performance.now()
    }

    // START is also what keeps drift from binding anything: a pad nobody has
    // touched never opens the window, however long the arm is left standing.
    if (!w.t0 || performance.now() - w.t0 < WINDOW) return

    let best, top = 0
    for (const [id, d] of w.peak) if (top < d) [top, best] = [d, id]

    this.armed = null
    w.onBound?.(this.map({id: best, mode: this.detected.get(best)}, w.callback))
  }


  map(state, callback) {
    const {id, mode} = state ?? this.lastMoved ?? {}
    if (typeof id != 'string' || typeof mode != 'string') return

    const mapping = new PadMapping(id, mode, callback, this)

    if (!this.mapped.has(id)) this.mapped.set(id, new Map())
    this.mapped.get(id).set(callback, mapping)

    if (!this.detected.has(id)) this.detected.set(id, mode)

    return mapping
  }


  unmap(id, callback) {
    const set = this.mapped.get(id)
    if (!set) return
    set.delete(callback)
    if (!set.size) this.mapped.delete(id)
  }


  on (type, cb) {this.listeners[type].add(cb)}
  off(type, cb) {this.listeners[type].delete(cb)}
}
