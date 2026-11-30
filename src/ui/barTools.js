// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a bar row can be transformed BY, as the toolbar that drives it.
//
// Here rather than inside the bar grid because that is not where it belongs: the
// transforms act on the frame being edited, so they go on the toolbar of whatever
// is editing it, beside the rest of that frame's controls (see
// panels/Distortion.vue).  The grid is the picture and the gesture, and a strip
// of buttons inside it was 18px of editor spent on the wrong thing.
//
// `fn` names a method on the bars view, which is what actually applies it -- each
// is a closed form in the coefficients, so none of them loses anything (see
// ui/HarmBars.vue and algo/Chebyshev.js).
//
// `label` is the glyph, `name` the two words beside it: a menu of sentences is a
// menu nobody reads, and a menu of glyphs alone is a puzzle.
//
// A Fourier frame has all but the bends (see algo/harmBasis.FOUR_OPS); `cheb`
// marks what is Chebyshev's alone.
export default [
  {label: '±y',   name: 'Flip polarity', fn: 'flipY'},
  {label: '±x',   name: 'Mirror x',      fn: 'flipX'},
  {label: 'odd',  name: 'Odd only',      fn: 'odd'},
  {label: 'even', name: 'Even only',     fn: 'even'},
  {label: '∿',    name: 'Soften',        fn: 'smooth'},
  {sep: true, cheb: true},
  {label: '◀', name: 'Bend toward -1', fn: 'left',  cheb: true},
  {label: '▶', name: 'Bend toward +1', fn: 'right', cheb: true},
]
