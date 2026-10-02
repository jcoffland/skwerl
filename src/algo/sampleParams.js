import SampleBuffer, {copyOf} from './SampleBuffer.js'
import {stretchRegion, pitchRegion, resampleRegion, replay}
  from './sampleEdit.js'

// The part of a sample that is not an edit.
//
// A fade, a gain, a pitch, a stretch: these are not things DONE to a buffer,
// they are things a buffer IS.  There is one fade at each end and not a stack
// of them, one gain and not a history of nudges -- so each is a value that gets
// moved around, and the buffer is worked out from the base every time rather
// than written over.  Dragging a fade back to nothing leaves no trace, because
// nothing was ever baked in.
//
// That is what separates these from sampleEdit's ops.  A cut removes samples and
// only the removed samples can put them back; a gain of -6dB is just what the
// gain is now.
//
// Order is fixed and matters: stretch changes the length, pitch is done at that
// length, gain is flat, and the fades are shaped over whatever came out -- so a
// fade stays on the ends of the sample however far the stretch moved them.

// How a stretch is done.  `resample` is the tape one -- length and pitch move
// together, and it is exact rather than resynthesised.  The other two are the
// phase vocoder, which holds the pitch, differing in how they carry phase
// across frames (see IPLVocoder, PhaseVocoderDR).
export const ALGOS = [
  {id: 'resample', label: 'Resample (pitch follows)'},
  {id: 'ipl',      label: 'Vocoder (IPL)'},
  {id: 'pvdr',     label: 'Vocoder (PVDR)'},
]


export const DEFAULTS = {
  gain:    0,                    // dB
  pitch:   0,                    // semitones
  stretch: 1,                    // length multiplier
  // Resampling by default: it is exact rather than resynthesised, so a clip
  // that has not been asked for anything clever comes back as itself.
  algo:    'resample',           // how that stretch is done
  fadeIn:  {len: 0, curve: 1},   // len in samples of the finished buffer
  fadeOut: {len: 0, curve: 1},
}


export const paramsOf = p => ({...DEFAULTS, ...p,
  fadeIn:  {...DEFAULTS.fadeIn,  ...p?.fadeIn},
  fadeOut: {...DEFAULTS.fadeOut, ...p?.fadeOut}})


// Anything still at its default costs nothing to leave out, which keeps a
// project free of noise saying every sample is unchanged
export function trimParams(p) {
  const out = {}

  for (const key of ['gain', 'pitch', 'stretch', 'algo'])
    if (p[key] != DEFAULTS[key]) out[key] = p[key]

  for (const key of ['fadeIn', 'fadeOut'])
    if (0 < p[key]?.len) out[key] = {len: p[key].len, curve: p[key].curve}

  return out
}


export const isDefault = p => !Object.keys(trimParams(paramsOf(p))).length


// A fade's shape, 0..1 in and 1..0 out.  `curve` is the exponent: 1 is a
// straight line, below it opens fast, above it holds back.
export const curveAt = (t, curve) => Math.pow(t, curve)


// ...and the exponent that puts the curve through a point, which is what
// dragging its middle asks for.  A drag to the very top or bottom would want
// an exponent of zero or infinity, so both ends are held off.
export function curveFor(t, v) {
  t = Math.min(0.999, Math.max(0.001, t))
  v = Math.min(0.999, Math.max(0.001, v))

  return Math.min(8, Math.max(0.125, Math.log(v) / Math.log(t)))
}


// The gain a fade is applying at sample `i` of a buffer `len` long
export function fadeGain(i, len, p) {
  let g = 1

  if (0 < p.fadeIn.len && i < p.fadeIn.len)
    g *= curveAt(i / p.fadeIn.len, p.fadeIn.curve)

  const from = len - p.fadeOut.len

  if (0 < p.fadeOut.len && from < i)
    g *= curveAt((len - i) / p.fadeOut.len, p.fadeOut.curve)

  return g
}


// The half that has to be RENDERED: a stretch and a shift are the vocoder's
// work and there is no shortcut for either.  What comes back is never written
// to -- the base it came from is not either, which is the whole point of
// holding these as values (see MediaResolve).
//
// With nothing to render it hands back the BASE, not a copy of it.  At
// hundreds of megabytes a clip that is set to nothing in particular -- which
// is most of them -- was being duplicated on load and again on every edit, for
// arrays identical to the ones already in hand.  A caller that means to write
// to the result takes its own copy (see applyParams).
export function renderParams(chans, rate, params) {
  const p    = paramsOf(params)
  const opts = {vocoder: p.algo == 'resample' ? 'ipl' : p.algo}
  let out = chans
  let len = out[0]?.length ?? 0
  if (!len) return chans

  if (p.stretch != 1) {
    // Resampling IS the stretch: reading the clip at another rate is what
    // makes it longer, and its pitch coming with it is the point
    out = p.algo == 'resample'
      ? resampleRegion(out, len, p.stretch)
      : stretchRegion(out, len, p.stretch, opts)

    len = out[0].length
  }

  if (p.pitch) out = pitchRegion(out, len, p.pitch, opts)

  return out
}


// ...and the half that is only a level, which is why a gain and a fade can be
// heard while they are being dragged without anything being rebuilt: they are
// one multiplier per sample, and a gain node can carry it (see SampleEditor).
//
// Keeping them OUT of the rendered samples matters for more than speed.  Baked
// in, previewing a change means dividing the old one back out -- and a fade
// goes to zero at its own end, so that division is by nothing at all and the
// preview comes back a thousand times too loud.
export const levelAt = (i, len, p) =>
  Math.pow(10, p.gain / 20) * fadeGain(i, len, p)


// Everything, for when the samples have to carry it themselves: saving,
// exporting, and what the worker is handed.  Always arrays of its own -- these
// are written to here, and go on to callers that transfer them.
export function applyParams(chans, rate, params) {
  const p   = paramsOf(params)
  const got = renderParams(chans, rate, p)
  const out = got === chans ? chans.map(copyOf) : got
  const len = out[0]?.length ?? 0
  const g   = Math.pow(10, p.gain / 20)
  const fading = 0 < p.fadeIn.len || 0 < p.fadeOut.len

  if (g != 1 || fading)
    for (const ch of out)
      for (let i = 0; i < len; i++)
        ch[i] *= fading ? g * fadeGain(i, len, p) : g

  return out
}


// What a sample IS: the base it came from, the edits made to it, and the values
// it is set to, in that order.  One function, so the worker and the editor
// cannot arrive at different audio (see MediaResolve, SampleFace).
export function derive(chans, rate, edits, params) {
  const doc = new SampleBuffer(chans.map(ch => ch.slice()), rate)

  replay(doc, edits)

  return applyParams(doc.chans, rate, params)
}
