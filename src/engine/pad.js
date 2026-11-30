// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a USB game controller's axes and buttons ARE.
//
// The standard mapping (`Gamepad.mapping == 'standard'`) fixes what every index
// means, so they are named rather than numbered here: `btn3` says nothing about
// which one your thumb is on and `y` says all of it.  These are the names the
// mapping panel shows.
export const PAD_AXES = ['lx', 'ly', 'rx', 'ry']

export const PAD_BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt',
  'back', 'start', 'l3', 'r3', 'up', 'down', 'left', 'right', 'home']

export const PAD_CONTROLS = [...PAD_AXES, ...PAD_BUTTONS]

export const PAD_LABELS = {
  lx: 'Left X',  ly: 'Left Y',  rx: 'Right X', ry: 'Right Y',
  a:  'A',       b:  'B',       x:  'X',       y:  'Y',
  lb: 'LB',      rb: 'RB',      lt: 'L Trig',  rt: 'R Trig',
  back:  'Back', start: 'Start', l3: 'L3',     r3: 'R3',
  up:    'Up',   down:  'Down',  left: 'Left', right: 'Right',
  home:  'Home',
}

// Which of the two lists an index is in
export const padNames = kind => kind == 'ax' ? PAD_AXES : PAD_BUTTONS

// A stick springs back to centre, so an absolute mapping parks the knob half
// way the moment it is let go: an axis integrates its deflection instead, and
// only what stays where it is put is read as a position.
export const padMode = kind => kind == 'ax' ? 'rel' : 'abs'

// How a control's position becomes a knob's 0..1.  Short, because they sit in
// a select the width of a column (see components/CtrlMatrix.vue); what each one
// is for is in the help.
export const PAD_MODES = {abs: 'Abs', bi: 'Bi', rel: 'Rel'}


// `<device>-<kind>-<index>`.  The device may itself contain dashes, so it is
// whatever is left of the last two segments -- as a MIDI control id is (see
// MIDIHandler.parseControl).
export const parseControl = id => {
  const p = id.split('-')
  return {id, index: +p.at(-1), kind: p.at(-2), device: p.slice(0, -2).join('-')}
}


export const controlID = (device, kind, index) => `${device}-${kind}-${index}`


// What a control is called.  Named from the standard mapping unless the device
// is known NOT to follow it: a mapping saved against a pad that is not plugged
// in has nothing to ask, and standard is what almost every pad is.
export const controlLabel = (id, std = true) => {
  const {kind, index} = parseControl(id)
  const name = padNames(kind)[index]

  if (std && name) return PAD_LABELS[name]
  return `${kind == 'ax' ? 'Axis' : 'Button'} ${index}`
}
