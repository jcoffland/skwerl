// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One value per voice: `[current voice, ...values]`, NaN where a voice is not
// sounding.  The engine publishes a watched port in this shape
// (BufferEngine._pub) and a component sends the same as state when its display
// needs it -- a linked compound's face carries only the state element, so a
// view that must work there reads the component's message rather than a port
// (see Wavetable).  One shape, so one set of readers.
export const curOf = d => d ? d[0] | 0 : 0


export const valOf = (d, vo) => {
  const v = d?.[vo + 1]
  return isFinite(v) ? v : undefined
}


// The sounding voices as marks to draw -- `{value, vo, live}`, the current one
// LAST so drawing them in order lands the newest on top.  Voices reading the
// same value are one mark: a chord playing one sample from one position is a
// single line, not sixteen stacked on it.
export function marksOf(d) {
  const seen = new Map

  for (const vo of soundingOf(d)) {
    const value = valOf(d, vo)
    seen.delete(value)            // a duplicate takes the later voice's place
    seen.set(value, {value, vo})
  }

  const marks = [...seen.values()]
  return marks.map((m, i) => ({...m, live: i == marks.length - 1}))
}


// Which voices are sounding, the current one LAST -- a view that draws them in
// order lands the newest on top, the way the Scope does
export function soundingOf(d) {
  if (!d) return []

  const cur = curOf(d)
  const vos = []

  for (let vo = 0; vo < d.length - 1; vo++)
    if (vo != cur && isFinite(d[vo + 1])) vos.push(vo)

  if (isFinite(d[cur + 1])) vos.push(cur)
  return vos
}
