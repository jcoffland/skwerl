// The frame document: N shapes, one authoring description each, and nothing
// about what they are for (see docs/Wavetable_Editor.md).
//
// What is checked here is that the document is a NARROW gate -- a foreign or
// hand-edited file cannot get a shape past it that nothing can render -- and
// that the two descriptions it holds so far render to what they claim: bar k is
// T_(k+1), and an equation is sampled rather than projected, so a corner stays a
// corner.
//
//   node test/frames.js
import {FORMAT, MAX_FRAMES, RAW_SIZE, DEF_SRC, KIND_LABEL, KINDS, ampsOf,
  blankFrame, frameOf, docOf, frameCount, posOf, renderFrame, frameHarm, asKind,
  insFrame, delFrame, docPreview, docFile, docKinds, docKey, rawOf}
  from '../src/engine/frameDoc.js'
import {BASES, BASIS_LABEL, phasesOf, renderBasis, analyzeBasis, FOUR_OPS}
  from '../src/algo/harmBasis.js'
import {framePoints} from '../src/engine/frameDoc.js'
import {wavFromDoc, docSamples} from '../src/engine/wtWave.js'
import {wavetableOf, tableDoc} from '../src/engine/wavetableFile.js'
import {MAX_POINTS, pointsOf, fitPoints, fitCurve, sampleCurve, segAt, warp,
  handleMode} from '../src/algo/CurveShape.js'
import WaveTable, {WaveMorph, sampleFarrow} from '../src/algo/WaveTable.js'
import {check, done} from './lib/check.js'
import {MAX_HARM, MAX_AMP, LUT, analyze, readLut, xAt}
  from '../src/algo/Chebyshev.js'

const near = (a, b, tol) => Math.abs(a - b) <= tol

// The worst error between a rendered table and what it should be
const worst = (lut, fn) => {
  let e = 0
  for (let i = 0; i < lut.length; i++)
    e = Math.max(e, Math.abs(lut[i] - fn(xAt(i, lut.length))))
  return e
}

const harm = amps => ({kind: 'harm', basis: 'cheb', amps})
const eq   = src  => ({kind: 'equation', src})
const four = (amps, phases = []) =>
  ({kind: 'harm', basis: 'four', amps, phases})
// One harmonic, as a row of the right length
const only = (h, v = 1, n = MAX_HARM) =>
  Array.from({length: n}, (_, k) => k == h - 1 ? v : 0)


// --- the gate ---------------------------------------------------------------
check('format', FORMAT == 1 && MAX_FRAMES == 256)

const blank = blankFrame()
check('blank frame is the identity',
  blank.kind == 'harm' && blank.basis == 'cheb' &&
  blank.amps.length == MAX_HARM && blank.amps[0] == 1 &&
  blank.amps.every((a, k) => k ? a == 0 : true))

// A row is always MAX_HARM numbers, whatever arrived: a build with a different
// MAX_HARM, or a file with a bar past the row's end
check('amps padded', ampsOf([0.5]).length == MAX_HARM)
check('amps truncated', ampsOf(new Array(99).fill(1)).length == MAX_HARM)
check('amps clamped', ampsOf([99, -99])[0] == MAX_AMP &&
  ampsOf([99, -99])[1] == -MAX_AMP)
check('amps of junk', ampsOf(['x', null, undefined])[0] == 0)
check('amps of nothing is the identity', ampsOf(null)[0] == 1)

// Anything this build cannot render is the identity rather than a guess
check('unknown kind', frameOf({kind: 'bezier', points: []}).kind == 'harm' &&
  frameOf({kind: 'bezier'}).amps[0] == 1)
check('unknown basis',
  frameOf({kind: 'harm', basis: 'legendre', amps: [0, 0, 1]}).amps[0] == 1,
  'a bag in another basis is a DIFFERENT curve on the same axis')
check('a cheb bag carries no phases',
  frameOf(harm([1])).phases === undefined,
  'that basis is cosine-only; a zero row per frame is a zero row per project')
check('a four bag does', frameOf(four([1])).phases?.length == MAX_HARM)
check('...wrapped into turns', frameOf(four([1], [-0.25, 1.25])).phases[0] ==
  0.75 && near(frameOf(four([1], [-0.25, 1.25])).phases[1], 0.25, 1e-6))
check('...and junk is zero', frameOf(four([1], ['x', null])).phases[0] === 0)
check('missing basis is cheb', frameOf({kind: 'harm', amps: [0, 1]}).amps[1] == 1)
check('equation without a src', frameOf({kind: 'equation'}).src === '')
check('nothing at all', frameOf(null).kind == 'harm')

check('a document is at least one frame',
  docOf(null).frames.length == 1 && docOf({frames: []}).frames.length == 1)
check('frames capped',
  docOf({frames: new Array(999).fill(blank)}).frames.length == MAX_FRAMES)
check('frameCount', frameCount({frames: [blank, blank, blank]}) == 3 &&
  frameCount(null) == 1)
check('every frame goes through the gate',
  docOf({frames: [{kind: 'nope'}, harm([0, 1])]}).frames[0].amps[0] == 1)

check('posOf', posOf(0, 1) == 0 && posOf(0, 5) == 0 && posOf(4, 5) == 1 &&
  posOf(2, 5) == 0.5)


// --- what a frame renders to -------------------------------------------------
// Bar k IS harmonic k+1, which is the claim the whole basis rests on: index 0 is
// T_1 = x, index 2 is T_3 = 4x^3 - 3x
check('identity renders y = x',
  worst(renderFrame(blank), x => x) < 1e-6)

const t3 = new Array(MAX_HARM).fill(0)
t3[2] = 1
check('bar 3 renders T_3',
  worst(renderFrame(harm(t3)), x => 4 * x ** 3 - 3 * x) < 1e-5)

check('a harm frame with no amps is the identity',
  worst(renderFrame(harm(null)), x => x) < 1e-6)

// Sampled, not projected -- which is the whole reason renderFrame reads the
// description rather than the bars.  A hard clip through 32 harmonics rings by
// over a percent; sampled it is exact.
const clip = x => Math.max(-1, Math.min(1, 4 * x))
const sampled = worst(renderFrame(eq('clamp(4*x, -1, 1)')), clip)
const projected = (() => {
  const lut = renderFrame(harm([...analyze(clip)]))
  return worst(lut, clip)
})()
check('an equation is sampled', sampled < 1e-6, `err ${sampled.toExponential(1)}`)
check('...where its projection rings', 0.01 < projected,
  `err ${(projected * 100).toFixed(2)}%`)

// `i` is the index itself, for the lines a normalized position cannot express:
// every third frame, or the i'th harmonic per frame
{
  const f = eq('sin(tau*(i+1)*(x+1)/2)')
  const at = (lut, u) => lut[Math.round(u * (lut.length - 1))]

  // Read at a fraction of the axis, so the tolerance is a grid step of the
  // shape's slope and not the render's own accuracy
  check('equation reads i',
    near(at(renderFrame(f, 0, undefined, 0), 0.25), 1, 5e-3) &&
    near(at(renderFrame(f, 0, undefined, 1), 0.25), 0, 5e-3),
    'harmonic i+1 per frame, which no arithmetic on m can recover')
  check('...and defaults to 0', renderFrame(f).every((v, k) =>
    v === renderFrame(f, 0, undefined, 0)[k]))
  check('...and the document renders it per frame',
    docPreview([f, f, f]).data.slice(0, 128).some((v, k) =>
      v !== docPreview([f, f, f]).data[128 + k]))
}

check('equation reads m',
  near(readLut(renderFrame(eq('m'), 0.25), 0), 0.25, 1e-6) &&
  near(readLut(renderFrame(eq('m'), 0.75), 0), 0.75, 1e-6),
  'one expression over every frame is what makes a morph sweep')

// A shape that cannot be rendered is the identity; one that diverges is bounded.
// x/0 is Infinity, not NaN, and an accumulator downstream latches either.
check('a bad equation is the identity',
  worst(renderFrame(eq('tanh(')), x => x) < 1e-6)
check('an empty equation is the identity',
  worst(renderFrame(eq('')), x => x) < 1e-6)

const div = renderFrame(eq('1/x'))
let ok = true
for (let i = 0; i < LUT; i++)
  if (!Number.isFinite(div[i]) || MAX_HARM * MAX_AMP < Math.abs(div[i]))
    ok = false
check('a divergent equation is finite and bounded', ok)


// --- bars, and converting between modes --------------------------------------
check('a harm frame\'s bars are exact',
  frameHarm(harm(t3)).amps[2] == 1 && frameHarm(harm(t3)).amps[0] == 0)

const eqBars = frameHarm(eq('x')).amps
check('an equation\'s bars are its projection',
  near(eqBars[0], 1, 1e-3) && eqBars.slice(1).every(a => Math.abs(a) < 1e-3))

const soft = frameHarm(eq('tanh(3*x)')).amps
const ref  = analyze(x => Math.tanh(3 * x))
check('...and match analyzing the shape',
  soft.every((a, k) => near(a, ref[k], 2e-3)))

// Model (A): switching mode REPLACES the description
check('asKind to the same kind is a copy',
  asKind(harm(t3), 'harm').amps[2] == 1)
check('asKind to harm projects',
  near(asKind(eq('tanh(3*x)'), 'harm').amps[0], ref[0], 2e-3))
check('asKind to equation replaces',
  asKind(harm(t3), 'equation').src == DEF_SRC &&
  asKind(harm(t3), 'equation', 0, 'x*x').src == 'x*x')
check('asKind to an unknown kind is the identity',
  asKind(harm(t3), 'bezier').amps[0] == 1)

// The lossy half of (A), stated as a measurement rather than assumed: a corner
// converted to bars does not come back
const corner = asKind(eq('clamp(4*x, -1, 1)'), 'harm')
const lost   = worst(renderFrame(corner), clip)
check('converting a corner to bars loses it', 0.01 < lost,
  `err ${(lost * 100).toFixed(2)}% -- the price of one description per frame`)


// --- drawn points -------------------------------------------------------------
// The mode that stores exactly what a Curve, a Map and a curve clip store,
// so a shape moves between a lane and a frame without being converted.  Those are
// 0..1 both ways and this axis is -1..1, which is the whole of the difference --
// and which makes the two default handles the identity transfer curve.
{
  const draw = points => ({kind: 'spline', points})
  const line = [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]

  const ident = worst(renderFrame(draw(line)), x => x)
  check('the two default handles ARE the identity', ident < 1e-6,
    `err ${ident.toExponential(1)}`)

  // The gate is the format's own, so a frame and a curve file cannot disagree
  // about what a point list is (see algo/CurveShape.pointsOf)
  check('a spline needs two points',
    frameOf(draw([{t: 0, v: 0}])).kind == 'harm' &&
    frameOf(draw([])).kind == 'harm')
  check('...sorted', frameOf(draw([{t: 1, v: 1}, {t: 0, v: 0}])).points[0].t == 0,
    'sampleCurve binary-searches the segment and needs them ordered')
  check('...in range', pointsOf([{t: -9, v: 9, c: -9}, {t: 1, v: 1}])[0].t == 0 &&
    pointsOf([{t: -9, v: 9, c: -9}, {t: 1, v: 1}])[0].v == 1 &&
    pointsOf([{t: -9, v: 9, c: -9}, {t: 1, v: 1}])[0].c == -1)
  check('...and numbers', frameOf(draw([{t: 0, v: 'x'}, {t: 1, v: 1}])).kind ==
    'harm')
  // Off the constant, not a number that happened to be past it: the cap moved
  // once (128 -> 1024) and a literal quietly stopped testing anything
  check('...capped at MAX_POINTS', frameOf(draw(Array.from(
    {length: MAX_POINTS + 11}, (_, i) => ({t: i / (MAX_POINTS + 10), v: 0.5}))))
    .points.length == MAX_POINTS, 'what a shape may hold is the format\'s')

  // The curvature is the same warp a Curve reads, which is what "the same list"
  // has to mean if a shape is to move between them unchanged
  const bend = [{t: 0, v: 0, c: 0.6}, {t: 1, v: 1, c: 0}]
  const bendErr = worst(renderFrame(draw(bend)),
    x => sampleCurve(bend, x * 0.5 + 0.5) * 2 - 1)
  check('a segment bends the way a Curve bends', bendErr < 1e-6,
    `err ${bendErr.toExponential(1)}`)

  // ...and a shape drawn with flats is a clipper, with corners a bar row could
  // only approximate
  const flat = draw([{t: 0, v: 0.25, c: 0}, {t: 0.25, v: 0.25, c: 0},
    {t: 0.75, v: 0.75, c: 0}, {t: 1, v: 0.75, c: 0}])
  const hard = worst(renderFrame(flat),
    x => Math.max(-0.5, Math.min(0.5, x)))
  check('a drawn clipper clips exactly', hard < 1e-6,
    `err ${hard.toExponential(1)} -- no ripple, where 32 bars would ring`)

  // A drawn frame's points are its OWN: nothing is fitted, so opening one to
  // edit hands back the handles that were dragged
  const own = framePoints(draw(bend))
  check('a drawn frame gives its own points back',
    own.length == 2 && own[0].c == 0.6 && own[1].v == 1)

  // ...and anything else is the FEWEST points that describe its shape, which is
  // what makes switching a frame to this mode worth doing at all
  const straight = framePoints(blank)
  check('a straight curve fits to two points', straight.length == 2,
    `${straight.length} of a possible ${MAX_POINTS}`)

  const soften = framePoints(eq('tanh(3*x)'))
  const softErr = worst(renderFrame(draw(soften)), x => Math.tanh(3 * x))
  check('a smooth curve fits within tolerance', softErr < 0.01,
    `${soften.length} points, err ${softErr.toExponential(1)}`)

  // The honest limit of a fit, stated rather than assumed: deviation is measured
  // on a grid of MAX_POINTS, so a corner BETWEEN two of them is cut by up to a
  // grid step's worth of the slope it turns through.  Which is the argument for
  // `raw` and against fitting a capture.
  const corners = framePoints(eq('clamp(4*x, -1, 1)'))
  const cornErr = worst(renderFrame(draw(corners)), clip)
  check('a corner costs about a grid step', cornErr < 0.02 && 0.002 < cornErr,
    `${corners.length} points, err ${cornErr.toExponential(1)}`)

  // Model (A) again: switching to this mode REPLACES the description with the
  // points, and switching away projects them like anything else
  const asDraw = asKind(eq('tanh(3*x)'), 'spline')
  check('asKind to spline draws the shape', asDraw.kind == 'spline' &&
    worst(renderFrame(asDraw), x => Math.tanh(3 * x)) < 0.01)
  check('...and back to bars is the projection',
    near(asKind(asDraw, 'harm').amps[0], ref[0], 5e-3))

  // Douglas-Peucker on its own, since it is the one piece here with an algorithm
  check('fitPoints keeps the ends', fitPoints(t => t)[0].t == 0 &&
    fitPoints(t => t).slice(-1)[0].t == 1)
  check('...and splits only past the tolerance',
    fitPoints(t => t < 0.5 ? 0 : 1, 0.002).length == 4,
    'both sides of the step, and both ends')
  check('...and a loose tolerance keeps fewer',
    fitPoints(t => 0.5 + 0.4 * Math.sin(6 * t), 0.2).length <
    fitPoints(t => 0.5 + 0.4 * Math.sin(6 * t), 0.002).length)
}


// --- Bezier handles, beside the exponential bend ------------------------------
// Both forms live in one format for good: an exponential bend is not a cubic
// Bezier, so converting the one into the other would move every Curve, Map,
// curve clip and envelope in every saved project.  What is checked here is
// that carrying both costs the OLD form nothing, and that the new one cannot
// author a shape that is not a function.
{
  const P = (t, v, o, i) => {
    const p = {t, v, c: 0}
    if (o) p.out = o
    if (i) p.in  = i
    return p
  }

  // A shape with no handles is exactly the shape it always was
  const bent = [{t: 0, v: 0, c: 0.7}, {t: 1, v: 1, c: 0}]
  let old = 0
  for (let i = 0; i <= 200; i++)
    old = Math.max(old, Math.abs(sampleCurve(bent, i / 200) - warp(i / 200, 0.7)))
  check('a `c` segment is untouched', old < 1e-12,
    `err ${old.toExponential(1)} -- which is the whole reason both forms exist`)

  // Handles at a third of the span ARE the straight line, which is the identity
  // a cubic has to reproduce or nothing else about it can be trusted
  const third = [P(0, 0, {t: 1 / 3, v: 1 / 3}), P(1, 1, null, {t: -1 / 3, v: -1 / 3})]
  let line = 0
  for (let i = 0; i <= 200; i++)
    line = Math.max(line, Math.abs(sampleCurve(third, i / 200) - i / 200))
  check('handles at a third are the line itself', line < 1e-9,
    `err ${line.toExponential(1)}`)

  // A flat pair is an ease, symmetric about the middle
  const ease = [P(0, 0, {t: 0.5, v: 0}), P(1, 1, null, {t: -0.5, v: 0})]
  check('flat handles are an ease', near(sampleCurve(ease, 0.5), 0.5, 1e-6) &&
    sampleCurve(ease, 0.25) < 0.15 && 0.85 < sampleCurve(ease, 0.75),
    `${sampleCurve(ease, 0.25).toFixed(4)} .. ${sampleCurve(ease, 0.75).toFixed(4)}`)
  check('...and its ends are still its points',
    sampleCurve(ease, 0) === 0 && sampleCurve(ease, 1) === 1)

  // A handle reaching past its own segment would fold t(s) back and stop the
  // shape being a function.  A hand-edited file can ask for exactly that, so the
  // clamp is in the evaluator and not only in an editor.
  const fold = [P(0, 0, {t: 1, v: 0.9}), P(0.5, 1, null, {t: -1, v: -0.9}),
    P(1, 1)]
  let mono = true, prev = -1
  for (let i = 0; i <= 400; i++) {
    const y = sampleCurve(fold, i / 400)
    if (y < prev - 1e-9) mono = false
    prev = y
  }
  check('a handle past its segment cannot fold the curve', mono)

  // ...and the range is what every reader of this format is promised
  const over = [P(0, 0.5, {t: 0.4, v: 0.9}), P(1, 0.5, null, {t: -0.4, v: 0.9})]
  let out = true
  for (let i = 0; i <= 200; i++) {
    const y = sampleCurve(over, i / 200)
    if (y < 0 || 1 < y) out = false
  }
  check('...and an overshoot is clamped to the range', out)

  // The gate: a handle that is zero on both axes is NO handle, or every shape in
  // every saved project grows two keys it does not use
  const gated = pointsOf([{t: 0, v: 0, out: {t: 0, v: 0}},
    {t: 1, v: 1, in: {t: -0.3, v: 0.2}}])
  check('a zero handle is dropped', gated[0].out === undefined &&
    JSON.stringify(gated[0]) == '{"t":0,"v":0}')
  check('...and a real one is kept', gated[1].in.t == -0.3)
  check('...and clamped', pointsOf([{t: 0, v: 0, out: {t: 9, v: -9}},
    {t: 1, v: 1}])[0].out.t == 1)

  // The mode: STORED where the point carries one, read off the handles where it
  // does not -- which is every point saved before the field existed, and why
  // nothing upgrades.  Inferred-only, a corner dragged near collinear silently
  // became smooth and started moving the other handle.
  check('handleMode: none', handleMode({t: 0, v: 0, c: 0}) === null)
  check('...symmetric', handleMode(P(0, 0, {t: 0.2, v: 0.1},
    {t: -0.2, v: -0.1})) == 'sym')
  check('...smooth', handleMode(P(0, 0, {t: 0.2, v: 0.1},
    {t: -0.1, v: -0.05})) == 'smooth')
  check('...a corner', handleMode(P(0, 0, {t: 0.2, v: 0.1},
    {t: -0.1, v: 0.05})) == 'corner')
  check('...and one side alone is a corner',
    handleMode(P(0, 0, {t: 0.2, v: 0.1})) == 'corner')

  check('a stored mode wins over the inference',
    handleMode({...P(0, 0, {t: 0.2, v: 0.1}, {t: -0.2, v: -0.1}),
      mode: 'corner'}) == 'corner')
  check('...but not over a missing handle',
    handleMode({...P(0, 0, {t: 0.2, v: 0.1}), mode: 'sym'}) == 'corner')
  check('...and not with no handles at all',
    handleMode({t: 0, v: 0, c: 0, mode: 'smooth'}) === null)
  check('...and an unknown one falls back to the shape',
    handleMode({...P(0, 0, {t: 0.2, v: 0.1}, {t: -0.2, v: -0.1}),
      mode: 'wild'}) == 'sym')

  // ...and it survives the gate with the pair it describes, and only with one
  {
    const kept = pointsOf([{t: 0, v: 0, out: {t: 0.2, v: 0.1},
      in: {t: -0.1, v: 0.05}, mode: 'corner'}, {t: 1, v: 1}])
    check('the gate keeps a stored mode', kept[0].mode == 'corner')

    const bare = pointsOf([{t: 0, v: 0, mode: 'sym'}, {t: 1, v: 1, mode: 'wild'}])
    check('...never on a bare point',
      bare[0].mode === undefined && bare[1].mode === undefined)

    const one = pointsOf([{t: 0, v: 0, out: {t: 0.2, v: 0.1}, mode: 'sym'},
      {t: 1, v: 1}])
    check('...nor on a single handle', one[0].mode === undefined)

    // The gate is also what the editor's own Load goes through now, so a file
    // it saved comes back with its handles: mapping the fields by hand dropped
    // every one of them (see algo/CurveShape.pointsOf)
    const saved = JSON.parse(JSON.stringify([
      {t: 0, v: 0.2, c: 0.3, out: {t: 0.2, v: 0.1}},
      {t: 0.5, v: 0.8, out: {t: 0.1, v: 0}, in: {t: -0.1, v: 0}, mode: 'sym'},
      {t: 1, v: 0.4, in: {t: -0.2, v: 0.1}}]))
    const back = pointsOf(saved)

    check('a saved shape reloads with its handles',
      back[0].out.t == 0.2 && back[1].mode == 'sym' && back[2].in.t == -0.2)
    check('...and its bends', back[0].c == 0.3)
  }

  // ...and a FIT that uses them, which is what switching a frame to drawn mode
  // gives you: cubics where they win on point count, a polyline where they do
  // not.  Stated as measurements, since "worth it" is a count and an error.
  {
    const worstOf = (pts, fn) => {
      let e = 0
      for (let k = 0; k <= 400; k++)
        e = Math.max(e, Math.abs(sampleCurve(pts, k / 400) - fn(k / 400)))
      return e
    }

    const handles = pts => pts.filter(q => q.out || q.in).length
    const soft = t => (Math.tanh(3 * (2 * t - 1)) / Math.tanh(3) + 1) / 2
    const wave = t => 0.5 + 0.45 * Math.sin(2 * Math.PI * t)
    const step = t => Math.max(0, Math.min(1, (4 * (2 * t - 1) + 1) / 2))
    const hash = t => 0.5 + 0.4 * Math.sin(40 * t)

    const bez = fitCurve(soft)
    check('a smooth curve fits in CUBICS', handles(bez) &&
      bez.length < fitPoints(soft).length && worstOf(bez, soft) < 0.01,
      `${bez.length} with handles against ${fitPoints(soft).length} without`)

    const osc = fitCurve(wave)
    check('...and so does a cycle of one', handles(osc) &&
      osc.length < fitPoints(wave).length && worstOf(osc, wave) < 0.01,
      `${osc.length} against ${fitPoints(wave).length}`)

    // A straight line is two points either way, and two handles sitting at a
    // third of one are two controls that do nothing
    const line = fitCurve(t => t)
    check('a line takes no handles at all',
      line.length == 2 && !handles(line) && worstOf(line, t => t) < 1e-9)

    // A corner is straight either side of a break, which a polyline says in
    // fewer points and says exactly
    check('a corner falls back to segments', !handles(fitCurve(step)),
      `${fitCurve(step).length} points`)

    // ...and so does a shape that would need more cubics than a polyline is
    // worth, which is the other half of what "too large" means
    check('...and so does a shape past the cubic budget',
      !handles(fitCurve(hash)),
      `${fitCurve(hash).length} points, all straight`)
    check('every fit stays inside the cap',
      [soft, wave, step, hash, t => t].every(fn =>
        fitCurve(fn).length <= MAX_POINTS))
  }


  // ...and a frame drawn with them renders through the document like any other
  const f = {kind: 'spline', points: ease}
  check('a drawn frame may be a Bezier',
    near(renderFrame(f)[(LUT - 1) >> 1], 0, 2e-3),
    'the ease at the middle of the axis, which is y = 0 on -1..1')
}


// --- where the bend sits ------------------------------------------------------
// `s` slides a segment's bend off the middle without being a second curve form.
// What has to hold: absent it, every shape is bit-for-bit what it was; with it,
// the curve still passes through exactly warp(0.5, c) at the anchor -- which is
// what lets the editor solve c from a dragged value with one closed form -- and
// the segment stays a monotone function of t between its own endpoints.
{
  const at = (s, c, u) => sampleCurve(
    [{t: 0, v: 0, c, ...(s ? {s} : {})}, {t: 1, v: 1, c: 0}], u)

  let drift = 0
  for (const c of [-1, -0.5, -0.1, 0, 0.1, 0.5, 1])
    for (let i = 0; i <= 200; i++)
      drift = Math.max(drift, Math.abs(at(0, c, i / 200) - warp(i / 200, c)))
  check('no skew is the shape it always was', drift === 0,
    `err ${drift.toExponential(1)} -- nothing upgrades, so this has to be exact`)

  let anchor = 0
  for (const c of [-0.8, -0.3, 0, 0.3, 0.8])
    for (const s of [-0.9, -0.5, 0, 0.5, 0.9])
      anchor = Math.max(anchor,
        Math.abs(at(s, c, (1 + s) / 2) - warp(0.5, c)))
  check('...and the bend is still warp(0.5, c) AT the anchor', anchor < 1e-12,
    `err ${anchor.toExponential(1)} -- the editor solves c off exactly this`)

  let steps = 0, lo = 1, hi = 0
  for (const c of [-1, 0, 1])
    for (const s of [-0.9, -0.45, 0.45, 0.9]) {
      let prev = -Infinity
      for (let i = 0; i <= 500; i++) {
        const y = at(s, c, i / 500)
        if (y < prev - 1e-12) steps++
        prev = y
        lo = Math.min(lo, y); hi = Math.max(hi, y)
      }
    }
  check('...monotone, and inside the range', !steps && lo === 0 && hi === 1,
    `${steps} steps back, ${lo}..${hi}`)

  // A skew of 0 must not survive the gate as a key: a centred bend serializes
  // the way it did before the field existed, same rule as a zero handle
  check('a centred skew is dropped',
    JSON.stringify(pointsOf([{t: 0, v: 0, c: 0.5, s: 0}, {t: 1, v: 1}])[0]) ==
    '{"t":0,"v":0,"c":0.5}')

  // ...and the bend itself is one more optional parameter, by the same rule: a
  // straight, centred, handleless segment is a t and a v and nothing else
  check('a straight segment is two numbers',
    JSON.stringify(pointsOf([{t: 0, v: 0, c: 0}, {t: 1, v: 1}])) ==
    '[{"t":0,"v":0},{"t":1,"v":1}]')
  check('...a real one is kept, and clamped',
    pointsOf([{t: 0, v: 0, s: 0.4}, {t: 1, v: 1}])[0].s == 0.4 &&
    pointsOf([{t: 0, v: 0, s: 9}, {t: 1, v: 1}])[0].s == 0.9)

  // It rides the `c` form alone: a segment with handles is a Bezier and reads
  // neither field (see sampleCurve)
  const bez = [{t: 0, v: 0, c: 0.5, s: 0.8, out: {t: 1 / 3, v: 1 / 3}},
    {t: 1, v: 1, in: {t: -1 / 3, v: -1 / 3}}]
  let line = 0
  for (let i = 0; i <= 200; i++)
    line = Math.max(line, Math.abs(sampleCurve(bez, i / 200) - i / 200))
  check('a Bezier segment ignores it', line < 1e-9, `err ${line.toExponential(1)}`)
}


// --- the two harmonic bases ---------------------------------------------------
// Both on the SAME axis -- n samples, uniform, over -1..1 -- with `basis` saying
// which of the two a bag of bars is.  That is the whole design, and what it costs
// is stated here as a measurement: the two are DIFFERENT curves for the same
// numbers, so switching between them is a conversion and not a relabelling.
{
  check('every basis is named', BASES.every(b => BASIS_LABEL[b]))

  const TAU = Math.PI * 2
  // A table read at a fraction of the axis.  Nearest sample, so a check on one
  // is good to a grid step of the shape's slope and not to the render's own
  // accuracy -- which is what GRID is.
  const at   = (lut, u) => lut[Math.round(u * (lut.length - 1))]
  const GRID = 2e-3

  // sum a_k sin(2 pi ((k+1) u + p_k)), u across the axis
  const h3 = renderBasis('four', only(3, 0.75), only(3, 0.125),
    new Float32Array(LUT))
  let err = 0
  for (let i = 0; i < LUT; i++) {
    const u = i / (LUT - 1)
    err = Math.max(err, Math.abs(h3[i] - 0.75 * Math.sin(TAU * (3 * u + 0.125))))
  }
  check('a four bag is sine, phase in turns', err < 1e-6,
    `err ${err.toExponential(1)} -- the convention algo/Harmonics.js uses`)

  // Phase 0 is a sine and 0.25 a cosine, which is what "turns" has to mean
  const sn = renderBasis('four', only(1), [], new Float32Array(LUT))
  const cs = renderBasis('four', only(1), only(1, 0.25), new Float32Array(LUT))
  check('phase 0 is a sine', near(at(sn, 0), 0, GRID) && near(at(sn, 0.25), 1, GRID))
  check('...and a quarter turn is a cosine',
    near(at(cs, 0), 1, GRID) && near(at(cs, 0.25), 0, GRID))

  // The axis is inclusive of both ends, so a full cycle repeats its first sample
  check('the axis is a whole cycle', near(at(sn, 1), at(sn, 0), GRID),
    'one sample in 2048 of phase, which the rest of the document already costs')

  // Analysis is exact where the table WAS that bag -- amps and phases both
  const back = analyzeBasis('four', h3)
  check('a four bag analyzes back exactly',
    near(back.amps[2], 0.75, 1e-5) && near(back.phases[2], 0.125, 1e-5),
    `${back.amps[2].toFixed(6)} @ ${back.phases[2].toFixed(6)}`)
  check('...and leaks nothing into the rest',
    [...back.amps].every((a, k) => k == 2 || a < 1e-5))

  // THE fact the axis decision turns on, measured: the same numbers in the two
  // bases are not the same shape.  A cheb bag read as a waveform is the
  // polynomial T_(k+1)(2u - 1), NOT cos kt -- so `T_k(cos t) = cos kt` is the
  // bridge that makes a bar row a harmonic row, and never a conversion between
  // consumers.
  const cheb1 = renderFrame(harm(only(1)))
  check('cheb bar 1 is a RAMP across the axis',
    near(at(cheb1, 0), -1, GRID) && near(at(cheb1, 0.5), 0, GRID) &&
    near(at(cheb1, 1), 1, GRID))
  check('...where four bin 1 is a sine', near(at(sn, 0.75), -1, GRID),
    'same numbers, different curve; `basis` is what tells them apart')

  // Coefficients are ABSOLUTE, as the Chebyshev ones are: the additive
  // oscillator peak-normalizes and a frame must not, since a stage's own
  // amplitude is part of its shape
  const two = renderBasis('four', only(1).map((v, k) => k < 2 ? 1 : 0), [],
    new Float32Array(LUT))
  let peak = 0
  for (const v of two) peak = Math.max(peak, Math.abs(v))
  check('a four bag is not normalized', 1 < peak, `peak ${peak.toFixed(3)}`)

  // Switching basis is a conversion, and it costs what a mode switch costs
  const asCheb = asKind(four(only(3)), 'harm', 0, '', 'cheb')
  check('asKind converts the basis', asCheb.basis == 'cheb' &&
    asCheb.phases === undefined)
  const lost = worst(renderFrame(asCheb),
    x => Math.sin(TAU * 3 * (x + 1) * 0.5))
  check('...and it is lossy, like every other conversion', lost < 0.05,
    `err ${lost.toExponential(1)} -- a sine over the axis IS reachable in 32 ` +
    'Chebyshev terms, so this one is nearly free')
  check('asKind to the same basis is a copy',
    asKind(four(only(3)), 'harm', 0, '', 'four').amps[2] == 1)

  // ...and a frame in either basis renders through the document like any other
  const doc = docOf({frames: [four(only(2)), harm(only(1))]})
  check('a document holds both bases',
    doc.frames[0].basis == 'four' && doc.frames[1].basis == 'cheb')
  check('...and both draw', docPreview(doc.frames).data.some(v => v) &&
    Number.isFinite(docPreview(doc.frames).data[0]))
  check('...and the file keeps the phases',
    docOf(JSON.parse(JSON.stringify(docFile(doc)))).frames[0].phases.length ==
    MAX_HARM)
}


// --- the frame list ----------------------------------------------------------
const two = [harm(t3), blank]

check('insert copies its neighbour',
  insFrame(two, 1)[1].amps[2] == 1 && insFrame(two, 1).length == 3,
  'a blank frame is a hole a scanning index falls into')
check('insert at 0 copies forward', insFrame(two, 0).length == 3)
check('insert clamps its position', insFrame(two, 99).length == 3 &&
  insFrame(two, -5).length == 3)
check('insert takes what it is given',
  insFrame(two, 1, eq('x*x'))[1].kind == 'equation')
check('insert stops at the cap',
  insFrame(new Array(MAX_FRAMES).fill(blank), 0).length == MAX_FRAMES)
check('insert into nothing', insFrame(null, 0).length == 1)

check('delete', delFrame(two, 0).length == 1 &&
  delFrame(two, 0)[0].amps[0] == 1)
check('delete keeps one frame', delFrame([blank], 0).length == 1)
check('delete clamps', delFrame(two, 99).length == 1)
check('delete from nothing', delFrame([], 0).length == 1)

check('the list goes through the gate too',
  insFrame([{kind: 'nope'}], 1)[0].amps[0] == 1 &&
  delFrame([{kind: 'nope'}, blank, blank], 1)[0].amps[0] == 1)

check('every kind is named', KINDS.every(k => KIND_LABEL[k]))


// --- the fingerprint ----------------------------------------------------------
// What the two places that must notice a document CHANGED compare, without
// comparing the document: the editor's own history, which is only valid for the
// shapes it was made against, and the media resolver, which rebuilds an
// oscillator's table when what the worker holds is not what is asked for.
{
  const sameAs = (a, b) => docKey(a) == docKey(b)
  const bars   = [harm(only(3)), eq('tanh(3*x)')]

  check('a key is stable', sameAs(bars, [harm(only(3)), eq('tanh(3*x)')]))
  check('nothing at all has one', docKey(null) == docKey([]))

  // Every description, and every part of one, has to move it -- a key that
  // misses a change is an edit nobody hears
  const moves = [
    ['an amplitude',  [harm(only(3, 0.999999))]],
    ['a phase',       [four(only(3), only(3, 0.001))]],
    ['a basis',       [four(only(3))]],
    ['an expression', [harm(only(3)), eq('tanh(3.0*x)')]],
    ['a frame added', [...bars, blank]],
    ['their order',   [bars[1], bars[0]]],
  ]

  const base = [harm(only(3))]
  for (const [what, frames] of moves)
    check(`...and ${what} moves it`,
      !sameAs(frames, what == 'a phase' || what == 'a basis' ? base : bars))

  // Points, and the long-payload path -- a raw frame is 5.5KB of base64, which is
  // hashed once and memoized by the string itself
  const line = [{kind: 'spline', points: [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]}]
  const bent = [{kind: 'spline', points: [{t: 0, v: 0, c: 0.5}, {t: 1, v: 1, c: 0}]}]
  check('...and a handle moves it', !sameAs(line, bent))

  const flat = rawOf(new Float32Array(RAW_SIZE))
  const one  = rawOf(new Float32Array(RAW_SIZE).fill(0).map((_, i) =>
    i == 1000 ? 0.5 : 0))
  check('...and one sample of 2048 moves it', !sameAs([flat], [one]),
    'the payload is hashed whole, not sampled')
  check('...and hashing one twice agrees', sameAs([flat], [rawOf(
    new Float32Array(RAW_SIZE))]))
}


// --- the document, drawn ------------------------------------------------------
// A stack of transfer curves read by an index IS a wavetable, so the drawing
// cannot tell which it was handed -- which is the point (see docPreview)
{
  const one = docPreview([blank])
  check('one frame is one row', one.rows == 1 && one.count == 1)
  check('...sampled across the domain', one.cols == 128 &&
    one.data.length == 128)
  check('...and it is the identity', one.data[0] < -0.98 &&
    0.98 < one.data[127])

  // Clamped to the unit box: a wave that leaves it would be drawn outside its
  // own row and over the one in front
  const loud = docPreview([harm([2])])
  check('a row is clamped to +/-1',
    loud.data.every(v => -1 <= v && v <= 1))

  // A document past the row cap is SAMPLED, not drawn in full, and the first and
  // last frames are always among the rows kept
  const many = docPreview(new Array(200).fill(0).map((_, i) =>
    eq(`${i / 199} * x`)))
  check('a big document is sampled to the cap', many.rows == 48 &&
    many.count == 200)
  check('...keeping the first frame', Math.abs(many.data[127]) < 0.02)
  check('...and the last', 0.9 < many.data[47 * 128 + 127])

  // `m` is read per row, so one expression is a whole table
  const swept = docPreview(new Array(8).fill(eq('m*x')))
  check('a swept expression makes a table', swept.rows == 8 &&
    Math.abs(swept.data[127]) < 0.02 && 0.9 < swept.data[7 * 128 + 127])

  check('a junk document still draws', docPreview(null).rows == 1 &&
    docPreview([{kind: 'nope'}]).data.every(Number.isFinite))
}


// --- the file -----------------------------------------------------------------
// A `.skwerl-wt` is the DESCRIPTIONS and nothing about how they are read, which
// is what makes one file neutral between an oscillator and a distortion
{
  const doc  = {frames: [harm([0, 0, 1]), eq('tanh(3*x)')], frame: 1, eq: 'x'}
  const file = docFile(doc)

  check('the file names its format', file.wt == FORMAT)
  check('...and holds the frames', file.frames.length == 2 &&
    file.frames[0].amps[2] == 1 && file.frames[1].src == 'tanh(3*x)')
  check('...and a derived polyline, and NOTHING else',
    Object.keys(file).sort().join() == 'frames,points,wt',
    Object.keys(file).join())

  // Through JSON, which is what actually happens to it
  const back = docOf(JSON.parse(JSON.stringify(file)))
  check('a round trip keeps the bars', back.frames[0].amps[2] == 1)
  check('...and the expression', back.frames[1].src == 'tanh(3*x)')
  const was = renderFrame(doc.frames[1], 0.5)
  const now = renderFrame(back.frames[1], 0.5)
  check('...and renders identically', now.every((v, i) => v === was[i]))

  // The derived polyline, for a reader that only understands curves.  Written
  // and never trusted: `docOf` has no opinion about it and the frames stay the
  // truth, so a hand-edited one cannot make a document read as a shape it is not.
  check('the file carries a derived polyline', 2 <= file.points.length &&
    file.points.every(pt => 0 <= pt.v && pt.v <= 1))
  check('...of frame 0', near(file.points[file.points.length - 1].v,
    (renderFrame(doc.frames[0])[LUT - 1] + 1) * 0.5, 2e-3))
  check('...and it is not read back',
    docOf({...file, points: [{t: 0, v: 1}, {t: 1, v: 0}]})
      .frames[0].amps[2] == 1)

  // A file from somewhere else goes through the same gate as `config.data`
  const alien = docOf({wt: 99, frames: [{kind: 'bezier', points: []}]})
  check('an unreadable file frame is the identity',
    alien.frames[0].kind == 'harm' && alien.frames[0].amps[0] == 1)
  check('a file with no frames is one frame', docOf({wt: 1}).frames.length == 1)

  // What a preview says in words, since a table's sample count means nothing here
  check('docKinds names the modes', docKinds(doc).join() ==
    `${KIND_LABEL.harm},${KIND_LABEL.equation}`, docKinds(doc).join())
  check('...and does not repeat one',
    docKinds({frames: [harm([1]), harm([0, 1])]}).length == 1)
}


// --- samples ------------------------------------------------------------------
// The kind that exists so a CAPTURED shape is not forced through a 32-term
// projection: a wavetable's harmonics run well past what a bar row holds
{
  const wave = new Float32Array(RAW_SIZE)
  for (let i = 0; i < RAW_SIZE; i++)
    wave[i] = Math.sin(2 * Math.PI * 9 * i / RAW_SIZE)      // 9 cycles

  const raw = rawOf(wave)
  check('samples are a frame', frameOf(raw).kind == 'raw')

  // Int16 is -96dB on a shape, which is why the frame stores it
  const back = renderFrame(raw, 0, new Float32Array(RAW_SIZE))
  let err = 0
  for (let i = 0; i < RAW_SIZE; i++) err = Math.max(err, Math.abs(back[i] - wave[i]))
  check('...to within a 16-bit step', err < 4e-5, `max ${err.toExponential(1)}`)

  // Read at any length: the samples span the axis, so reading one is a resample
  const small = renderFrame(raw, 0, new Float32Array(64))
  check('read at another length', small.length == 64 &&
    small.every(Number.isFinite))
  check('...and the ends are the ends', Math.abs(small[0] - wave[0]) < 1e-3 &&
    Math.abs(small[63] - wave[RAW_SIZE - 1]) < 1e-3)

  // A shape frozen: to `raw` is the one conversion that keeps everything the
  // axis can hold
  const frozen = asKind(eq('clamp(4*x, -1, 1)'), 'raw')
  check('a shape freezes to samples', frozen.kind == 'raw')
  check('...keeping its corner',
    worst(renderFrame(frozen), x => Math.max(-1, Math.min(1, 4 * x))) < 1e-3)

  // ...and the gate DECODES rather than trusting the string, so a truncated or
  // non-base64 payload is the identity and not silence with nothing to say why
  for (const bad of ['', 'not base64!!', '@@@@']) {
    const f = frameOf({kind: 'raw', data: bad})
    check(`unreadable samples (${bad || 'empty'}) are the identity`,
      f.kind == 'harm' && f.amps[0] == 1)
  }

  check('samples are named', KIND_LABEL.raw == 'samples')
}


// --- .wav, both ways ----------------------------------------------------------
// Serum interop, and import/export only: a .wav holds samples and nothing else,
// so a document that goes out through one loses every description behind it.
// Read back as the library reads one (see engine/wavetableFile.js).
{
  const docFromWav = bytes => tableDoc(wavetableOf('t.wav', bytes)[0])
  const doc = {frames: [harm([0, 0, 1]), eq('tanh(3*x)'), blank]}
  const wav = wavFromDoc(doc, 512)

  check('a document writes a .wav', 44 < wav.length)

  const got = docFromWav(wav)
  check('...and reads back frame for frame', got.frames.length == 3,
    `${got.frames.length}`)
  check('...as samples, not a projection',
    got.frames.every(f => f.kind == 'raw'))

  // Frame for frame, the shapes survive -- which is the only thing a .wav can
  // carry.  The DESCRIPTIONS do not, and that is the whole reason it is not the
  // store: `tanh(3*x)` comes back as 512 numbers.
  let err = 0
  for (let i = 0; i < 3; i++) {
    const was = renderFrame(docOf(doc).frames[i], posOf(i, 3), new Float32Array(512))
    const now = renderFrame(got.frames[i], posOf(i, 3), new Float32Array(512))
    for (let j = 0; j < 512; j++) err = Math.max(err, Math.abs(now[j] - was[j]))
  }

  check('...to within a 16-bit step', err < 4e-5, `max ${err.toExponential(1)}`)
  check('the expression is GONE', got.frames[1].src == undefined,
    'which is why .wav is not the store')

  // The frame size travels in the `clm ` chunk, or a .wav of one long buffer
  // would come back as one frame of the wrong length
  check('the frame size survives the trip',
    docFromWav(wavFromDoc(doc, 256)).frames.length == 3)

  check('a one-frame document round trips',
    docFromWav(wavFromDoc({frames: [blank]}, 512)).frames.length == 1)
}


// --- and as an oscillator's table ---------------------------------------------
// The other consumer.  A document says nothing about how it is read, so an
// oscillator renders the same shapes over PHASE where a distortion reads them
// over amplitude -- which is the whole claim the format rests on.
{
  const doc  = {frames: [harm([0, 0, 1]), eq('tanh(3*x)'), blank]}
  const samp = docSamples(doc, 512)

  check('a document renders to samples', samp.length == 3 * 512)
  check('...frame for frame', samp.every(Number.isFinite))

  // Frame 2 is the identity, so its last sample is the top of the ramp
  check('...in document order', 0.9 < samp[3 * 512 - 1],
    samp[3 * 512 - 1].toFixed(3))

  // ...and that is what an oscillator holds: a band-limited pyramid over it
  const wt = new WaveTable(samp, 512)
  check('a WaveTable builds from it', wt.size == 512 && 0 < wt.levels.length)

  check('a one-frame document is a plain cycle',
    docSamples({frames: [blank]}, 512).length == 512)
}


// --- one frame of that pyramid, rebuilt ---------------------------------------
// What makes a DRAG on an oscillator's frame audible: a whole pyramid is an FFT
// per level per frame and rides the commit, so a preview rebuilds the one frame
// it changed and the audio side splices it in (see MediaResolve.frameLevelOp and
// audio/Wavetable.onEdit).
//
// So the oracle is the full build: a spliced table has to be the table that
// would have been built, to the bit -- it is the same transform over the same
// cycle, and anything else would make a drag sound unlike its own release.
{
  const before = {frames: [harm(only(1)), harm(only(2)), eq('x'), blank]}
  const after  = {frames: [...before.frames]}
  after.frames[2] = eq('tanh(3*x)')

  const wt  = new WaveTable(docSamples(before, 512), 512)
  const ref = new WaveTable(docSamples(after, 512), 512)

  const cycle = renderFrame(after.frames[2], posOf(2, 4),
    new Float32Array(512), 2)
  const levels = WaveTable.frameLevels(cycle, 512)

  check('a frame builds its own pyramid',
    levels.length == wt.levels.length &&
    levels.every((l, k) => l.length == 512 >> k),
    `${levels.length} levels`)

  check('...spliced into the table', wt.setFrame(2, levels))

  const same = wt.levels.every((l, k) => l.every((v, i) => v === ref.levels[k][i]))
  check('...and it is the table a full build gives', same)

  // The other frames are what they were, which is the whole point: a splice is
  // per-frame contiguous and touches nothing else
  const wt0 = new WaveTable(docSamples(before, 512), 512)
  check('...leaving the frames around it alone',
    wt.levels[0].subarray(0, 512)
      .every((v, i) => v === wt0.levels[0][i]))

  check('a splice off the end is refused', !wt.setFrame(4, levels))
  check('...as is one of another size',
    !wt.setFrame(0, WaveTable.frameLevels(new Float32Array(256), 256)))

  // The Farrow banks are a function of the samples, and a splice leaves the
  // table object and the frame position alone -- so nothing about the read tells
  // the morph its cached bank is stale.  It has to be told (see
  // WaveMorph.invalidate); this is the check that says so.
  const m = new WaveMorph()
  m.begin(wt, 0, 0, 0)
  const was = sampleFarrow(m.level(0), 512, 0.25)

  wt.setFrame(0, levels)
  m.invalidate()

  const fresh = new WaveMorph()
  fresh.begin(wt, 0, 0, 0)

  check('a morph reads the spliced frame once invalidated',
    !near(sampleFarrow(m.level(0), 512, 0.25), was, 1e-6) &&
    sampleFarrow(m.level(0), 512, 0.25) ===
      sampleFarrow(fresh.level(0), 512, 0.25))
}


// --- the bend's exp table ----------------------------------------------------
// `warp` reads exp - 1 out of a table rather than calling Math.exp, which is a
// third off what a bent lane costs (see algo/CurveShape.js).  What it must not
// cost is the shape: an error here is every curve in every project drawn and
// PLAYED a little differently, with nothing on screen to say so.
{
  const exact = (u, c) => {
    if (-1e-6 < c && c < 1e-6) return u
    const k = c * 6
    return Math.expm1(k * u) / Math.expm1(k)
  }

  let worst = 0, ends = 0, mono = true

  for (let ci = -1000; ci <= 1000; ci++) {
    const c = ci / 1000
    let prev = -Infinity

    // The endpoints are a point's own value and are not negotiable
    ends = Math.max(ends, Math.abs(warp(0, c)), Math.abs(warp(1, c) - 1))

    for (let ui = 0; ui <= 1000; ui++) {
      const u = ui / 1000
      const v = warp(u, c)

      worst = Math.max(worst, Math.abs(v - exact(u, c)))
      if (v < prev - 1e-15) mono = false
      prev = v
    }
  }

  check('the bend table is within 1e-8 of exp', worst < 1e-8,
    `worst ${worst.toExponential(2)}`)
  check('...exact at both ends of a segment', !ends,
    `worst ${ends.toExponential(2)}`)
  // A bend that is not monotone is a shape that goes backwards in time
  check('...and monotone the whole way', mono)
}


// --- the segment search ------------------------------------------------------
// `segAt` is a validated HINT in front of a binary search, and both have to
// answer exactly what the walk from the front used to (see algo/CurveShape.js).
// A wrong answer here is a shape that renders differently in one place than
// another, and nothing on screen would say so -- so it is checked against the
// walk itself, on the cases built to make a remembered index lie: duplicate
// t (a copied run landing on a point), a jump past many points at once, two
// arrays alternating, and an array EDITED IN PLACE under the same identity.
{
  // What it replaced, verbatim
  const walk = (pts, phase) => {
    let i = 0
    while (i < pts.length - 1 && pts[i + 1].t <= phase) i++
    return i
  }

  const agree = (pts, ts) => ts.every(t => segAt(pts, t) == walk(pts, t))

  // 0, 1 and everything between, plus the point positions themselves -- the
  // ties are where an off-by-one hides
  const probes = pts => {
    const out = []
    for (let i = 0; i <= 200; i++) out.push(i / 200)
    for (const p of pts) out.push(p.t, p.t - 1e-9, p.t + 1e-9)
    return out
  }

  const even = n => Array.from({length: n}, (_, i) => ({t: i / (n - 1), v: 0.5}))

  let ok = true
  for (const n of [2, 3, 8, 129, 1024]) ok = ok && agree(even(n), probes(even(n)))
  check('segAt matches the walk it replaced', ok)

  // Ties: two points at the same t, which is what a copy dropped on one makes
  const dup = [{t: 0, v: 0}, {t: 0.5, v: 0.2}, {t: 0.5, v: 0.8}, {t: 1, v: 1}]
  check('...on duplicate t, the LAST of them',
    agree(dup, probes(dup)) && segAt(dup, 0.5) == 2)

  // Sweeping, then jumping: the hint is right for the sweep and must not
  // survive the jump
  const big = even(512)
  let jump = true
  for (let i = 0; i < 512; i++) {
    const t = (i * 0.37) % 1          // never adjacent to the last one
    jump = jump && segAt(big, t) == walk(big, t)
  }
  check('...across jumps that pass many points at once', jump)

  // Two shapes read alternately -- one entry cannot hold both, and taking the
  // other's index would be a silent wrong answer rather than a slow one
  const a = even(64), b = even(97)
  let alt = true
  for (let i = 0; i <= 200; i++) {
    const t = i / 200
    alt = alt && segAt(a, t) == walk(a, t) && segAt(b, t) == walk(b, t)
  }
  check('...alternating between two shapes', alt)

  // The same array, shortened in place: a drag edits a working copy through
  // `splice`, so the identity stays and the remembered index can point past the
  // end (see ui/kinds/curve/curveEdit.removeAt)
  const live = even(40)
  segAt(live, 0.97)                   // leave the hint near the end
  live.splice(3)                      // ...now a 3-point shape
  check('...after the array is edited in place',
    segAt(live, 0.97) == walk(live, 0.97) && agree(live, probes(live)))
}


console.log('\nthe bar row\'s transforms on a Fourier frame')
{
  // Checked against what each one IS in the waveform, not against the
  // arithmetic: flipping is -y, mirroring is the cycle played backwards, and
  // the other three keep the phases and act on the amplitudes as Chebyshev's
  // do (Joseph, 2026-10-01)
  const each   = f => Array.from({length: MAX_HARM}, (_, k) => f(k))
  const amps   = each(k => k < 7 ? 1 / (k + 1) : 0)
  const phases = each(k => (k * 0.137) % 1)
  const bins   = {amps, phases}
  const wave   = b => renderBasis('four', b.amps, b.phases, new Float32Array(LUT))
  const base   = wave(bins)
  const n      = base.length
  const err    = (a, f) =>
    a.reduce((e, v, i) => Math.max(e, Math.abs(v - f(i))), 0)

  check('flip polarity is -y', err(wave(FOUR_OPS.flipY(bins)),
    i => -base[i]) < 1e-4)
  check('mirror plays the cycle backwards', err(wave(FOUR_OPS.flipX(bins)),
    i => base[n - 1 - i]) < 1e-4)

  const odd = FOUR_OPS.odd(bins).amps, even = FOUR_OPS.even(bins).amps
  check('odd keeps harmonics 1, 3, 5 ...', odd[0] == 1 && odd[1] == 0 &&
    near(odd[2], 1 / 3, 1e-6))
  check('even keeps 2, 4, 6 ...', even[0] == 0 && near(even[1], 0.5, 1e-6))
  check('...and what comes out is plain arrays, as a frame stores them',
    Object.values(FOUR_OPS).every(op => Array.isArray(op(bins).amps) &&
      Array.isArray(op(bins).phases)))
  check('soften weighs the tail down and leaves the phases',
    FOUR_OPS.smooth(bins).amps[6] < amps[6] &&
    near(FOUR_OPS.smooth(bins).phases[3], phases[3], 1e-6))
}


done('frames')
