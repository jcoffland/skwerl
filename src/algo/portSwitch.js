import {PORT_PX} from '../engine/portConfig.js'

// What the two-way switches share: their face, their gate, and how a port of
// unknown shape is read (see audio/InputSwitch.js and OutputSwitch.js).
//
// The face is in px rather than cells.  A grid cell is not square, so a pitch
// in cells puts the dots at one spacing on a tall component and another on a
// wide one; these are the same dots at the same spacing whatever the box is
// (see UIView.dims, which squares the dot itself).
const PITCH = 18     // a port's share of the edge
const EDGE  = 9      // ...and how far past the edge its dot hangs
const LED   = 7      // ...and the lamp beside it


// A port's dot, centred in its own slot.  `k` may be a half, which is what puts
// the lone port between the two it chooses between.
export const dot = (side, name, k) => ({
  ui: 'port', [side]: name, units: 'px',
  [side == 'input' ? 'l' : 'r']: -EDGE,
  t: (k + 0.5) * PITCH - PORT_PX / 2,
})


// ...and its lamp, just inside the edge beside it: lit while that path is the
// one on (see ui/PortLED.vue)
export const led = (side, i, k) => ({
  ui: 'led', state: 'sel', index: i, units: 'px',
  [side == 'input' ? 'l' : 'r']: 4,
  t: (k + 0.5) * PITCH - LED / 2, w: LED, h: LED,
})


// The gate both are driven by: a LEVEL, not an edge.  0 is the first path and
// anything above it the second, so there is no state to carry and no order to
// arrive in -- unlike the selectors, which step a round robin (see
// algo/PortSelect.js).
//
// A fresh object per call: a port config is written on -- its resolved type,
// its value -- so two components sharing one would share those too.
export const gatePort = () =>
  ({type: 'signal', label: 'Gate', min: 0, max: 1, default: 0})


// Which path a sample is on
export const pathAt = g => 0 < g ? 1 : 0


// One sample of a port, whatever shape it resolved to: a channel of an audio
// pair, a signal's own sample, or a scalar's one value -- which is read into
// every channel, so a mono source through a stereo switch arrives centred
// rather than left-only (see AudioComponent, AutoBuffer).
export const sample = (buf, ch, s) => typeof buf == 'number' ? buf
  : Array.isArray(buf) ? buf[ch][s] : buf[s]
