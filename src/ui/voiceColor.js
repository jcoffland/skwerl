// One hue per voice, shared by every view that draws a whole voice domain: the
// Scope's traces, the filter response, a modulated knob's ring.  Voice 0 lands
// on the cyan those views used back when they only ever drew one, so a mono
// patch looks exactly as it did.
//
// The sounding voice is the bright one -- full alpha and a heavier line -- and
// the rest are faint behind it.  Drawing order does the rest: newest last.
export const voiceHue = vo => (190 + vo * 40) % 360

export const voiceColor = (vo, alpha = 1, light = 62) =>
  `hsla(${voiceHue(vo)}, 75%, ${light}%, ${alpha})`
