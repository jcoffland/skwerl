import {coefsOf, render, readLut, identity,
  MAX_HARM, MAX_AMP, LUT, xAt} from '../algo/Chebyshev.js'
import {renderBasis, analyzeBasis, phasesOf, basisOf}
  from '../algo/harmBasis.js'
import {compile} from '../algo/expr.js'
import {sampleCurve, pointsOf, fitCurve} from '../algo/CurveShape.js'
import {bytesToBase64, base64ToBytes} from '../algo/util.js'

// A frame document: N shapes, and nothing about what they are FOR.
//
// One frame is a distortion's transfer curve; N of them are a wavetable's
// frames; one is also a Curve, a Map or an Automation lane.  They are the same
// object because `T_k(cos t) = cos kt`: substitute `x = cos t` and a transfer
// curve IS a single-cycle waveform whose Fourier coefficients are its Chebyshev
// bars, so a bar editor and a harmonic editor are the same editor.  That is a
// BRIDGE and not a conversion -- the axis is one axis and each consumer reads it
// its own way (see algo/harmBasis.js).  The plan and the reasoning are in
// docs/Wavetable_Editor.md.
//
// Each frame carries EXACTLY ONE authoring description -- bars, an equation,
// drawn points, or captured samples.  Switching a frame's mode REPLACES its
// description rather than layering on it, which is what keeps undo carrying
// whole descriptions of a few dozen bytes (see asKind).
//
// What is deliberately not here: no index, no length, no mode, no blend
// position.  The document says what a shape IS and never how it is read, which
// is the same rule the curve kind already follows and the only reason one file
// can serve an oscillator and a distortion at once.

export const FORMAT     = 1
// 256 because that is the most any wavetable in media/wavetables holds, which is
// Serum's standard.  A frame costs no port and no face row, so the ceiling is
// about what a document should reasonably carry rather than about the component.
export const MAX_FRAMES = 256
export const KINDS      = ['harm', 'equation', 'spline', 'raw']
// What each is called on screen, and in this order: it is what the editor's mode
// buttons are built from, so a kind added is named and offered once.  Beside the
// kinds rather than in a view, since more than one view names them.
export const KIND_LABEL =
  {harm: 'bars', equation: 'f(x)', spline: 'draw', raw: 'samples'}
export const DEF_SRC    = 'tanh(3*x)'
// Samples a frame is FROZEN to, when a shape is turned into one.  Serum's frame
// size, so a document that came from a .wav keeps its own resolution and one
// that did not exports at the size everything else expects.
export const RAW_SIZE   = 2048
// What a rendered sample may come to.  An equation can ask for anything -- 1/x
// at zero is Infinity, not NaN, and an accumulator downstream latches it (see
// outputStage.js) -- so the axis has a ceiling.  It is the one the bars already
// have: 32 of them at MAX_AMP legitimately reach this.
const MAX_Y  = MAX_HARM * MAX_AMP
const IDENT  = identity()
const CACHE  = 64
// The waterfall's grid (see docPreview).  48 rows because that is what the
// drawing caps its line count at, so anything more would be rendered and then
// thrown away.
const DRAW_ROWS = 48
const DRAW_COLS = 128

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// Compiled equations, by source.  A hundred frames on one expression is one
// compile, and re-rendering a document after an edit is not a re-parse.  A
// failed parse is cached as null, so a bad expression is not re-attempted once a
// block.
const COMPILED = new Map

function compiled(src) {
  let fn = COMPILED.get(src)
  if (fn !== undefined) return fn

  try {fn = compile(src)} catch (e) {fn = null}

  if (CACHE <= COMPILED.size) COMPILED.clear()
  COMPILED.set(src, fn)

  return fn
}


// ...and the same for decoded samples, which is the more expensive of the two: a
// 2048-sample frame is 5.5KB of base64, and re-decoding every frame of a
// document on every edit would be most of a megabyte of work per keystroke.
const DECODED = new Map
// `base64ToBytes` maps an unknown character to zero rather than refusing, so the
// string is checked HERE.  Without this a corrupt or truncated payload decodes to
// noise and passes the gate as a shape, which is worse than being rejected:
// nothing on screen would say why the frame is static.
const B64 = /^[A-Za-z0-9+/]+={0,2}$/

function decoded(b64) {
  let d = DECODED.get(b64)
  if (d !== undefined) return d

  d = null

  if (b64 && !(b64.length % 4) && B64.test(b64)) try {
    const bytes = base64ToBytes(b64)
    const q     = new Int16Array(bytes.buffer, 0, bytes.length >> 1)

    if (q.length) {
      d = new Float32Array(q.length)
      for (let i = 0; i < q.length; i++) d[i] = q[i] / 32767
    }

  } catch (e) {
    d = null
  }

  if (CACHE <= DECODED.size) DECODED.clear()
  DECODED.set(b64, d)

  return d
}


// --- a document's fingerprint -------------------------------------------------
// A cheap key that CHANGES when a document does, for the two places that have to
// notice without comparing one: the editor's own history, which is only valid
// for the shapes it was made against, and the media resolver, which rebuilds an
// oscillator's table when what the worker holds is no longer what is asked for.
//
// Not a checksum of the serialized file.  A `raw` frame is 5.5KB of base64 and a
// document may hold 256 of them, so stringifying one per command would be a
// megabyte of work a keystroke.  Long payloads are hashed ONCE and memoized by
// the string itself, which is free after the first: a JS engine caches a string's
// hash code on the string, so the Map lookup never re-reads the bytes.
const KEYED = new Map

const fold = (h, v) => Math.imul(h ^ (v | 0), 0x01000193)

function hashStr(s, h) {
  for (let i = 0; i < s.length; i++) h = fold(h, s.charCodeAt(i))
  return h
}

function strKey(s) {
  if (s.length < 64) return hashStr(s, 0x811c9dc5)

  let k = KEYED.get(s)

  if (k === undefined) {
    k = hashStr(s, 0x811c9dc5)
    if (CACHE <= KEYED.size) KEYED.clear()
    KEYED.set(s, k)
  }

  return k
}


// Walked as stored rather than through the gate: this only has to move when the
// document does, and gating 256 frames per call would allocate more than the
// hash costs.
export function docKey(frames) {
  let h = 0x811c9dc5
  const num = v => {h = fold(h, Math.round((+v || 0) * 1e6))}

  for (const f of frames ?? []) {
    h = fold(h, strKey(String(f?.kind ?? '')))
    h = fold(h, strKey(String(f?.basis ?? '')))

    if (typeof f?.src  == 'string') h = fold(h, strKey(f.src))
    if (typeof f?.data == 'string') h = fold(h, strKey(f.data))

    for (const a of f?.amps   ?? []) num(a)
    for (const p of f?.phases ?? []) num(p)
    for (const p of f?.points ?? []) {num(p?.t); num(p?.v); num(p?.c)}
  }

  return h >>> 0
}


// Samples as a frame stores them: base64 Int16, which is half of what float32
// costs and -96dB on a SHAPE, where it is inaudible.  The same reasoning the
// page store uses (see docs/Long_Clips.md) and the same encoding a Wavetable's
// own table already persists in.
export function rawOf(samples) {
  const q = new Int16Array(samples.length)

  for (let i = 0; i < q.length; i++) {
    const v = samples[i]
    q[i] = Math.round(32767 * (v < -1 ? -1 : (1 < v ? 1 : v)))
  }

  return {kind: 'raw', data: bytesToBase64(new Uint8Array(q.buffer))}
}


// A row of coefficients as a document should hold it: MAX_HARM plain numbers,
// so neither a hand-edited file nor one from a build with a different MAX_HARM
// can put a bar past the row's end (see coefsOf, which pads and clamps)
export const ampsOf = amps => [...coefsOf(amps)]

export const blankFrame = () =>
  ({kind: 'harm', basis: 'cheb', amps: ampsOf(null)})


// One frame as this module wants it: one description, and one that can actually
// be rendered.  Anything else -- a kind from a later build, a missing payload --
// comes back as the IDENTITY rather than as a shape nothing can draw, so a
// foreign document loses the frames this build cannot read and keeps the rest.
//
// `basis` says which of the two harmonic bases a bag of bars is, and the two are
// different curves on the same axis -- so an unknown one is the identity and not
// a guess (see algo/harmBasis.js).  A `cheb` bag carries no phases: that basis is
// cosine-only, and a row of zeros stored per frame would be a row of zeros in
// every project.
export function frameOf(f) {
  if (f?.kind == 'harm') {
    const basis = basisOf(f.basis ?? 'cheb')

    if (basis == 'cheb') return {kind: 'harm', basis, amps: ampsOf(f.amps)}

    if (basis == 'four') return {kind: 'harm', basis, amps: ampsOf(f.amps),
      phases: [...phasesOf(f.phases)]}
  }

  if (f?.kind == 'equation') return {kind: 'equation', src: String(f.src ?? '')}

  // Drawn points, through the gate the format itself owns -- the same list a
  // Curve, a Map and an Automation lane store, so a shape moves between them
  // and a frame without being converted (see algo/CurveShape.js)
  if (f?.kind == 'spline') {
    const points = pointsOf(f.points)
    if (points) return {kind: 'spline', points}
  }

  // Samples are checked by DECODING them, not by looking at the string: a frame
  // whose base64 is truncated or is not base64 at all would otherwise pass the
  // gate and come out as silence with nothing to say why
  if (f?.kind == 'raw' && typeof f.data == 'string' && decoded(f.data))
    return {kind: 'raw', data: f.data}

  return blankFrame()
}


// The document.  At least one frame: a document of none has no shape at all, and
// every consumer would need a special case for it.
export function docOf(d) {
  const frames = Array.isArray(d?.frames) ? d.frames : []
  const n      = clamp(frames.length || 1, 1, MAX_FRAMES)

  return {frames: Array.from({length: n}, (_, i) => frameOf(frames[i]))}
}


export const frameCount = d =>
  clamp(Math.round(d?.frames?.length || 1), 1, MAX_FRAMES)


// The document as a `.skwerl-wt` holds it: the frames and the format, and
// nothing about how they are read.  Which is what makes one file neutral between
// consumers -- a distortion reads the frames as curves over signal amplitude, an
// oscillator as wavetable positions, and neither reading is written down.
//
// Read back with `docOf`, which the gate above already is: a file needs no reader
// of its own, because a file is not trusted any more than `config.data` is.
//
// ...plus a DERIVED polyline, so a reader that only understands curves still
// gets a usable shape out of the file (see framePoints).  Frame 0, because a
// document says nothing about how it is read and so has no current frame to
// prefer -- and a one-frame document, which is what a curve is, has only that
// one anyway.  Derived, so it is written and never trusted: `docOf` ignores it
// and the frames remain the truth.
export const docFile = d => {
  const frames = docOf(d).frames

  return {wt: FORMAT, frames, points: framePoints(frames[0])}
}


// The document as the one polyline a curve READER wants: frame 0, its own points
// where it is drawn and the fit of it where it is not.
//
// Every reader of a one-frame document goes through this and none of them stores
// what comes back: Curve and Map render it in the worker on every edit, and the
// face element draws it.  The polyline used to be kept in `config.data` beside
// the frames and rebuilt only by the panel, so a drag on the face wrote one of
// them and a drag in the panel wrote both -- and an undo put back whichever the
// edit had touched (Joseph, 2026-09-05).  Cheap enough to recompute that there
// is nothing to weigh: a drawn frame is a copy, and the rest is one render.
export const docPoints = d => framePoints(docOf(d).frames[0])


// Which authoring modes a document uses, named, for a preview to say what is in
// a file before anything is done with it
export const docKinds = d => [...new Set(docOf(d).frames.map(f => f.kind))]
  .map(k => KIND_LABEL[k] ?? k)


// Where frame `i` sits in a document of `n`, 0..1.  This is what an equation's
// `m` reads, and it is what makes ONE expression a morph sweep: `tanh((1 +
// 10*m)*x)` across eight frames is one knob walking from a hint to a wall, with
// nothing baked into any frame and the expression still editable.
//
// An expression also reads `i` -- the index itself -- for the lines `m` cannot
// express: every third frame, or the i'th harmonic per frame, which no arithmetic
// on a normalized position can recover without knowing the count.  So both travel
// together, and everything here takes them as one pair (see renderFrame).
export const posOf = (i, n) => n < 2 ? 0 : clamp(i, 0, n - 1) / (n - 1)


// The frame's shape sampled over `x` in -1..1, uniform in x.
//
// Rendered from the DESCRIPTION rather than through the bars, which is the
// difference that matters for an equation: sampling `clamp(4*x)` gives the
// corner it asks for, where projecting it onto 32 harmonics rings either side of
// one.  The lossy projection is paid only when a frame is CONVERTED to bars,
// which is what one-description-per-frame trades away.
//
// Uniform in x rather than in phase on purpose: the two differ by
// 1/sqrt(1 - x^2), so uniform-in-phase samples bunch at the ends and thin out in
// the middle -- backwards for a distortion, which wants its resolution at the
// knee.  A consumer that reads by phase converts on its own side.
export function renderFrame(f, m = 0, out = new Float32Array(LUT), at = 0) {
  const n = out.length

  if (f?.kind == 'equation') {
    const fn = compiled(f.src)
    if (!fn) return render(IDENT, out)

    for (let i = 0; i < n; i++) {
      const y = fn(xAt(i, n), m, at)
      out[i]  = Number.isFinite(y) ? clamp(y, -MAX_Y, MAX_Y) : 0
    }

    return out
  }

  // Drawn points are 0..1 both ways -- that is what a curve file holds -- and
  // this axis is -1..1, so the shape is read through the mapping between them.
  // Which means the two default handles, (0,0) to (1,1), are the identity.
  //
  // A drawn shape is bounded by the axis by construction, so there is no ceiling
  // to apply here as there is on an equation.
  if (f?.kind == 'spline') {
    const pts = pointsOf(f.points)
    if (!pts) return render(IDENT, out)

    for (let i = 0; i < n; i++)
      out[i] = sampleCurve(pts, xAt(i, n) * 0.5 + 0.5) * 2 - 1

    return out
  }

  // Samples span the axis whatever their count, so reading one is a resample --
  // 2048 of them into a 1024-point table for the DSP, or into 128 for a preview.
  // Linear, which is what the axis is read with everywhere else.
  if (f?.kind == 'raw') {
    const d = decoded(f.data)
    if (!d) return render(IDENT, out)

    const last = d.length - 1

    for (let i = 0; i < n; i++) {
      const p = n < 2 ? 0 : i * last / (n - 1)
      const j = p | 0
      out[i]  = j < last ? d[j] + (d[j + 1] - d[j]) * (p - j) : d[last]
    }

    return out
  }

  return renderBasis(f?.basis, f?.amps, f?.phases, out)
}


// The frame's bars in `basis`, as `{basis, amps, phases}` -- and `phases` only
// where that basis has any.
//
// Exact where the frame is already a bag in that basis; for anything else -- an
// expression, a drawn shape, samples, or a bag in the OTHER basis -- this is the
// 32-term projection of its shape, and so a conversion.  Which is what makes a
// basis switch cost the same as a mode switch, and for the same reason.
//
// Taken through the rendered table rather than from the description directly, so
// the bars shown are the bars of what is HEARD -- clamped, and interpolated the
// same way the audio path interpolates.
export function frameHarm(f, m = 0, basis = 'cheb', at = 0) {
  basis = basisOf(basis) ?? 'cheb'

  if (f?.kind == 'harm' && (f.basis ?? 'cheb') == basis)
    return basis == 'four'
      ? {basis, amps: [...coefsOf(f.amps)], phases: [...phasesOf(f.phases)]}
      : {basis, amps: [...coefsOf(f.amps)]}

  const out = analyzeBasis(basis, renderFrame(f, m, undefined, at))

  return basis == 'four'
    ? {basis, amps: [...out.amps], phases: [...out.phases]}
    : {basis, amps: [...out.amps]}
}


// The frame as a plain curve's polyline: `t` and `v` in 0..1, which is the
// format Curve, Map and Automation already store (see algo/CurveShape.js).
//
// Its own points where the frame is drawn -- exact, nothing fitted -- and the
// fewest that describe its shape where it is not: CUBICS where they win on point
// count, a polyline where they do not (see algo/CurveShape.fitCurve), so
// switching a frame to drawn mode hands back handles worth grabbing rather than
// a hedge of points on a smooth curve.  Both halves of one thing: it
// is what switching a frame to `spline` hands you to grab, and it is the derived
// polyline a document carries for a reader that only understands curves (see
// docFile).
//
// Values past the domain are clamped, which is the one thing this does not keep:
// a curve file is bounded 0..1 and a transfer curve's bars are not.
export function framePoints(f, m = 0, tol, at = 0) {
  const frame = frameOf(f)
  if (frame.kind == 'spline') return frame.points.map(p => ({...p}))

  const lut = renderFrame(frame, m, undefined, at)

  return fitCurve(t => clamp((readLut(lut, t * 2 - 1) + 1) * 0.5, 0, 1), tol)
}


// A frame in another mode.  Switching REPLACES the description: to bars that is
// the projection above, and away from them there is no expression that stands
// for a bag of bars, so it is a fresh one.  `src` is what the caller last typed,
// which is the nearest thing to keeping the work.
//
// To `raw` is the one conversion that loses nothing the axis can hold: the shape
// is frozen as it renders.  It is also the one that cannot be undone by
// converting back, since 2048 samples do not fit in 32 bars.
export function asKind(f, kind, m = 0, src = DEF_SRC, basis = 'cheb', at = 0) {
  if (kind == f?.kind &&
    (kind != 'harm' || (f.basis ?? 'cheb') == (basisOf(basis) ?? 'cheb')))
    return frameOf(f)

  if (kind == 'harm') return {kind: 'harm', ...frameHarm(f, m, basis, at)}

  if (kind == 'equation') return {kind: 'equation', src: String(src ?? '')}

  if (kind == 'spline')
    return {kind: 'spline', points: framePoints(f, m, undefined, at)}

  if (kind == 'raw')
    return rawOf(renderFrame(f, m, new Float32Array(RAW_SIZE), at))

  return blankFrame()
}


// The document as a waterfall can be drawn: every frame sampled to `cols`
// points, in the shape ui/WaveTableView.js reads.  Which is the unification made
// visible -- `T_k(cos t) = cos kt`, so a stack of transfer curves read by an
// index IS a wavetable, and the drawing cannot tell which it was handed.
//
// Here rather than in the view because it is arithmetic over the document and
// nothing to do with a canvas, and because the media gallery will want the same
// picture of a file nobody has loaded yet.
//
// `rows` defaults to what the drawing itself caps the line count at, so a
// 256-frame document costs 48 renders and not 256: the rows behind would be a
// pixel apart, and the point of the picture is the shape.
export function docPreview(frames, rows = DRAW_ROWS, cols = DRAW_COLS) {
  const doc = docOf({frames})
  const n   = doc.frames.length
  const nr  = Math.max(1, Math.min(rows, n))
  const out = new Float32Array(nr * cols)
  const lut = new Float32Array(cols)

  for (let r = 0; r < nr; r++) {
    const f = nr < 2 ? 0 : Math.round(r * (n - 1) / (nr - 1))
    renderFrame(doc.frames[f], posOf(f, n), lut, f)

    for (let c = 0; c < cols; c++) {
      const v = lut[c]
      out[r * cols + c] = v < -1 ? -1 : (1 < v ? 1 : v)
    }
  }

  return {rows: nr, cols, count: n, data: out}
}


// --- the frame list ---------------------------------------------------------
// Frames are edited as a whole list, which is what the descriptions being small
// buys: inserting one is a `set` of the list and undo carries the list, so there
// is no delta op to invent (see the doc's Undo section).

// A frame added is a COPY of the one before it, not a blank.  Under a scanning
// index a blank frame is a hole the sweep falls into; a copy is a starting point
// to move away from, which is what adding a frame is for.
export function insFrame(frames, at, frame) {
  const out = (frames ?? []).map(frameOf)
  if (MAX_FRAMES <= out.length) return out

  const i = clamp(Math.round(at ?? out.length), 0, out.length)
  out.splice(i, 0, frameOf(frame ?? out[i - 1] ?? out[i]))

  return out
}


export function delFrame(frames, at) {
  const out = (frames ?? []).map(frameOf)
  if (out.length < 2) return out.length ? out : [blankFrame()]

  out.splice(clamp(Math.round(at ?? 0), 0, out.length - 1), 1)

  return out
}
