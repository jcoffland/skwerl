// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A port's value <-> a 0..1 position, honouring the port's scale.  Shared by
// the controls that display a port (BaseCtrl) and by anything that drives one
// from a normalized position (CtrlMap), so both land on the same value.
//
// The curves themselves live in portCurve.js, which the DSP maps through too.

import {curve, posOf, valueAt, lo, hi, rest} from './portCurve.js'


// A step of 0 would divide by zero, so this one keeps `||`
const step = cfg => cfg.step || 0.000001

const bound = (cfg, value) => Math.max(lo(cfg), Math.min(hi(cfg), value))


export const round = (cfg, value) =>
  cfg.step == undefined ? value : Math.round(value / step(cfg)) * step(cfg)


export const clamp = (cfg, value) => round(cfg, bound(cfg, value ?? 0))


export const toPercent = (cfg, value) => posOf(curve(cfg), bound(cfg, value))


export const fromPercent = (cfg, percent) =>
  clamp(cfg, valueAt(curve(cfg), percent))


// Whether a control moving this port moves it continuously, and so ramps to
// each value rather than stepping onto it (see AudioEngine.sendValue).  A
// stepped port must land on its steps, and an enum has nothing in between.
export const glides = cfg => cfg.step == undefined && cfg.type != 'enum'


// Where the port rests, along the control's travel (see portCurve.rest)
export const restPercent = cfg => toPercent(cfg, rest(cfg))
