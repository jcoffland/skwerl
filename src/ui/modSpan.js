import {restPercent} from '../engine/portScale.js'

// What a wired signal does to a port, as a span along that port's own travel:
// it moves the control `depth` from `base`, both in 0..1.
//
// Everything that draws the reach a modulation opens up reads it from here --
// a knob's ring, a fader's band, an XY pad's rectangle -- because it has to
// answer exactly what `BufferEngine._span` does.  Two answers to it is a
// control promising one sweep while the DSP performs another.
//
// `mod` and `modMode` are passed apart rather than read off a port config: a
// control part way through a shift-drag holds a depth the config has not been
// told about yet, and that is the one it must draw.

export const modModeOf = (mod, modMode) =>
  modMode ?? (mod == undefined ? 'raw' : 'offset')


// `at` is where the control is set, already scaled to 0..1
export function modSpan(spec, at, mod, modMode) {
  // Scale mode has no depth of its own: the signal departs from where the port
  // RESTS and reaches the control itself, so the setting is what a full-scale
  // signal is worth
  if (modModeOf(mod, modMode) == 'scale') {
    const rest = restPercent(spec)
    return {base: rest, depth: at - rest}
  }

  return {base: at,
    depth: modModeOf(mod, modMode) == 'offset' ? (mod ?? 0) : 0}
}
