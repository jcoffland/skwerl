// The Oscilloscope: what it draws, and that caching what it drew changes
// nothing.
//
//   node test/scope.js
//
// Run test/build.sh first.  Two properties, both of which were broken:
//
//  - zoomed out, a pixel spans hundreds of samples, so it takes BOTH bounds to
//    describe.  Sending only the largest magnitude drew the positive envelope
//    as if it were the waveform, for any signal that was not symmetric.
//  - update() recomputes only the pixels the newly captured samples reach.  A
//    caching bug there does not throw or go silent, it just draws something
//    slightly wrong -- so it is checked against the uncached path directly.
import {join} from 'path'
import {installGlobals, makeCtx, WORK} from './harness.js'

await installGlobals()

const {default: Oscilloscope} = await import(join(WORK, 'audio/Oscilloscope.js'))
const {default: AudioUtil}    = await import(join(WORK, 'engine/AudioUtil.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const VOICES = 8
const RATE   = 48000
const BLOCK  = 128

const makeCtx2 = () => {
  const ctx = makeCtx(RATE, VOICES)
  ctx.voices    = Array.from({length: VOICES}, () => ({active: true, on: true}))
  ctx.lastVoice = 0
  ctx.util      = new AudioUtil(ctx)
  return ctx
}

// A signal port is one buffer per voice; a scalar port is ONE Float32Array
// indexed by voice.  Building the scalars the wrong way makes inputs.time[0] a
// buffer, and everything downstream of it quietly becomes NaN.
const mk     = () => new Float32Array(BLOCK)
const signal = v => Object.assign(
  Array.from({length: VOICES}, () => Float32Array.from(new Array(BLOCK).fill(v))),
  {connected: true})
const scalar = v => Object.assign(
  Float32Array.from(new Array(VOICES).fill(v)), {connected: true})
const audio  = wired => Object.assign(
  Array.from({length: VOICES}, () => [mk(), mk()]), {connected: wired})

const inputsFor = (time, wired, hold = 0) => {
  const ins = {
    trigger: signal(0), trigtype: 'rising',
    time:   scalar(time), hold:  scalar(hold), level:  scalar(0),
    offset: scalar(0),    scale: scalar(1),    sum:    scalar(0),
    freeze: scalar(0),
  }
  for (let ch = 0; ch < 4; ch++) ins[`input${ch}`] = audio(ch < wired)
  return ins
}

// Asymmetric on purpose: +1.0 peaks against -0.6 troughs is exactly the case
// where the largest magnitude is on the same side in every pixel.
const source = () => {
  let phase = 0, trig = 0

  return (ins, hz = 220) => {
    const t = ins.trigger[0]
    for (let i = 0; i < BLOCK; i++) {
      trig += 3.1 / RATE
      if (1 <= trig) trig -= 1
      t[i] = trig * 2 - 1
    }

    for (let vo = 0; vo < VOICES; vo++)
      for (let ch = 0; ch < 4; ch++) {
        const buf = ins[`input${ch}`][vo]
        let p = phase
        for (let i = 0; i < BLOCK; i++) {
          p += hz * (1 + ch * 0.5) / RATE
          const s = Math.sin(2 * Math.PI * p)
          buf[0][i] = buf[1][i] = 0 < s ? s : s * 0.6
        }
        if (ch == 3 && vo == VOICES - 1) phase = p
      }
  }
}

const CFG  = {state: {waveform: {_index: 1}}}
const grab = ctx => {
  let sent = null
  return [{...ctx, update: (i, data) => sent = data}, () => sent]
}

const floats = bytes =>
  new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)


// ---- zoomed out, both halves of the wave have to survive -------------------
{
  const ctx   = makeCtx2()
  const scope = new Oscilloscope(ctx)
  // Time=8s: a pixel spans 375 samples, more than a cycle at 220Hz.  The hold
  // is the full 8s so the trigger fires once and the whole window is captured
  // before the check -- otherwise the part past `end` reads as zero and the
  // count depends on where in the hold the redraw landed.
  const ins   = inputsFor(8, 1, 8)
  const drive = source()

  for (let b = 0; b < 4000; b++) {drive(ins); scope.process(ins, {}, ctx)}

  const [uctx, sent] = grab(ctx)
  scope.update(CFG, uctx)

  const out = floats(sent())
  const n   = out.length / 4
  const ch0 = out.subarray(0, n)

  // Every pixel here spans ~375 samples, which at 220Hz is more than a full
  // cycle -- so every CAPTURED pixel must reach both the peak and the trough.
  // Counting negative points is not enough: keeping one extreme per pixel still
  // leaves a few negative ones wherever the trough happened to win, and that
  // passed against the bug it is here to catch.
  //
  // Pixels past `end` read as zero and are not the display's fault, so the
  // captured span is taken from the scope's own state rather than assumed.
  const len   = Math.round(8 * RATE)
  const ratio = len / scope.outSize
  const first = scope.trigPos - len * 0.5
  const last  = Math.floor((scope.trigPos + scope.postTrigCount - first) / ratio) - 1

  let spanning = 0, lo = 0, hi = 0

  for (let p = 0; p < last; p++) {
    const a = ch0[p * 2], b = ch0[p * 2 + 1]
    if (a < -0.4 && 0.8 < b) spanning++
    if (a < lo) lo = a
    if (hi < b) hi = b
  }

  check('zoomed out, a pixel carries both of its bounds',
    n == 2 * scope.outSize, `${n} points for ${scope.outSize} pixels`)
  check('...so every pixel reaches the trough as well as the peak',
    500 < last && 0.98 * last < spanning,
    `${spanning} of ${last} captured pixels span the wave`)
  check('...and the extremes are the signal`s own',
    lo < -0.4 && 0.8 < hi, `${lo.toFixed(2)} .. ${hi.toFixed(2)} of -0.6 .. 1.0`)

  const ch1 = out.subarray(n, 2 * n)
  let live = 0
  for (const v of ch1) if (v) live++
  check('an unwired channel draws flat', !live, `${live} non-zero`)
}


// ---- freeze blocks the trigger, and nothing else ---------------------------
// What the view's freeze switch drives (see ui/ScopeView.vue): the capture on
// screen has to stay where it is, while the rings go on taking audio so a zoom
// or a pan still reads it.
{
  const ctx   = makeCtx2()
  const scope = new Oscilloscope(ctx)
  const ins   = inputsFor(0.02, 1)
  const drive = source()

  const run = n => {
    for (let b = 0; b < n; b++) {drive(ins); scope.process(ins, {}, ctx)}
  }

  run(200)
  const trigPos = scope.trigPos
  check('it triggers while running', scope.triggered)

  ins.freeze.fill(1)
  const wrPos = scope.wrPos
  run(200)

  check('frozen, the trigger does not move', scope.trigPos == trigPos,
    `${scope.trigPos} vs ${trigPos}`)
  check('...but the rings keep taking audio', scope.wrPos != wrPos)

  // A held capture re-draws over a new window, which is what a frozen scope
  // zooming depends on.  `time` reaches update() through process(), so the
  // blocks still have to run -- and while frozen they do, all but the trigger.
  const [uctx, sent] = grab(ctx)
  scope.update(CFG, uctx)
  const at20ms = floats(sent()).slice()

  ins.time.fill(0.002)
  run(2)
  scope.update(CFG, uctx)

  check('...and a frozen capture re-draws at another time base',
    at20ms.some((v, i) => v !== floats(sent())[i]), 'window followed `time`')
  check('...off the same trigger', scope.trigPos == trigPos)

  ins.freeze.fill(0)
  run(200)
  check('running again, it triggers', scope.trigPos != trigPos,
    `${scope.trigPos} vs ${trigPos}`)
}


// ---- the cached redraw has to equal the uncached one -----------------------
// Both instances are the shipping code; one has its cache cleared before every
// redraw, which is what makes it the reference.  Anything that moves a pixel's
// sample range or scales its value is exercised here, because that is what a
// cache gets wrong.
{
  const ctx = makeCtx2()
  const inc = new Oscilloscope(ctx)
  const ref = new Oscilloscope(ctx)
  const insI = inputsFor(8, 2)
  const insR = inputsFor(8, 2)
  const driveI = source(), driveR = source()

  const [ictx, iSent] = grab(ctx)
  const [rctx, rSent] = grab(ctx)

  const both = (name, v) => {insI[name].fill(v); insR[name].fill(v)}

  const script = {
    400:  () => both('time', 2),
    900:  () => both('offset', 1),
    1400: () => both('time', 8),
    2000: () => insI.input1.connected = insR.input1.connected = false,
    2600: () => both('scale', 2),
    3200: () => both('time', 0.02),      // all the way in, to the upsample path
    3800: () => both('time', 8),
    4400: () => both('offset', 0),
  }

  let redraws = 0, differing = 0, first = ''

  for (let b = 0; b < 6000; b++) {
    script[b]?.()

    driveI(insI)
    driveR(insR)
    inc.process(insI, {}, ctx)
    ref.process(insR, {}, ctx)

    if (b % 3) continue                  // redraw at roughly UI rate

    inc.update(CFG, ictx)
    ref._key = undefined                 // the reference never reuses anything
    ref.update(CFG, rctx)
    if (!iSent() || !rSent()) continue

    redraws++
    const a = floats(iSent()), r = floats(rSent())

    if (a.length != r.length) {
      differing++
      first ||= `block ${b}: ${a.length} points vs ${r.length}`
      continue
    }

    for (let i = 0; i < a.length; i++)
      if (a[i] !== r[i]) {
        differing++
        first ||= `block ${b}, point ${i}: ${a[i]} vs ${r[i]}`
        break
      }
  }

  check('the cached redraw matches a full one, point for point',
    !differing && 500 < redraws, `${redraws} redraws, ${differing} differing`)
  if (first) console.log(`    first difference: ${first}`)
}


// ---- an unwired trigger follows the first wired input ----------------------
// One lead into `input0` has to be a working scope.  The trigger buffer is left
// flat here, so anything that fires came from the input and nowhere else.
{
  const run = (wired, wire) => {
    const ctx   = makeCtx2()
    const scope = new Oscilloscope(ctx)
    const ins   = inputsFor(0.02, wired)
    const drive = source()

    ins.trigger.connected = wire
    for (let b = 0; b < 200; b++) {
      drive(ins)
      ins.trigger[0].fill(0)     // flat either way: only the input has an edge
      scope.process(ins, {}, ctx)
    }
    return scope
  }

  const scope = run(1, false)
  const buf   = scope.bufs[scope.currentBuf][0]
  const at    = i => buf[(scope.trigPos + i + scope.size) & scope.mask]

  check('an unwired trigger follows the first wired input', scope.triggered)
  check('...on the same edge it would have found on `trigger`',
    at(-2) <= 0 && 0 < at(-1), `${at(-2).toFixed(3)} -> ${at(-1).toFixed(3)}`)

  check('...but a wired one still wins', !run(1, true).triggered)
  check('...and with nothing wired at all there is no edge',
    !run(0, false).triggered)
}


console.log(failed ? `\n${failed} check(s) failed` : '\noscilloscope ok')
process.exit(failed ? 1 : 0)
