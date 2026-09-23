import {KINDS, SAMP_EXT} from './MediaRegistry.js'
import {formats as audioFormats, findFormat} from './encode.js'

// What a kind can be WRITTEN as.
//
// One form is the usual case and the dialog shows no choice.  A kind with more
// than one is where the Type dropdown comes from, and that dropdown is the only
// place the choice lives: a wavetable's `.wav` used to be an Export button on
// two different panels that wrote into the library, which is not what Export
// means anywhere else (see docs/File_Access.md).

// The two forms a shape is kept in.  A `.skwerl-wt` holds the DESCRIPTIONS, so
// tanh(3*x) comes back as that and not as a fit of it; a `.wav` holds samples,
// which is Serum interop and lossy by nature (see engine/wtWave.js).
const WAVETABLE = [
  {id: 'wt',  ext: '.skwerl-wt', label: 'Skwerl Document'},
  {id: 'wav', ext: '.wav',       label: 'Serum Table'},
]

// ...and the two a curve is.  One shape, or a whole Automation -- every lane
// and every clip on it (see engine/mediaSave.SAVABLE.Automation).  The dropdown
// is what makes the difference visible: the dialog names the file from the
// chosen one, so the overwrite it warns about is the file that will be written
// (Joseph, 2026-09-19).
const CURVE = [
  {id: 'curve', ext: '.skwerl-curve', label: 'Curve'},
  {id: 'auto',  ext: '.skwerl-auto',  label: 'Automation'},
]

// A sample that is a DOCUMENT goes out as one: the file it reads and the
// regions it plays of it, which is what a chopped-up break IS (see
// engine/sampDoc.js).  The only form offered for one -- audio is what a Bounce
// makes (see saveFormats).
export const SAMP = {id: 'samp', ext: SAMP_EXT, label: 'Skwerl Sample'}

export const AUDIO = new Set(['sample', 'recording'])


// Audio is asked of the browser rather than listed: which codecs a machine can
// encode is the machine's own answer, and it depends on the rate (see
// encode.formats).
export async function saveFormats(kind, rate = 48000, channels = 2,
    doc = false) {
  if (kind == 'wavetable') return WAVETABLE
  if (kind == 'curve')     return CURVE

  // A sample that is a DOCUMENT is saved as one, and only as one: it is a page
  // of JSON naming a file, and turning it into audio is a different act with a
  // name of its own (see WaveEditor.bounce).  Offered the encodings as well, a
  // save of a clip's regions could quietly become a render of them (Joseph,
  // 2026-09-23).
  if (AUDIO.has(kind))
    return doc ? [SAMP] : (await audioFormats(rate, channels)).map(asSave)

  const ext = KINDS[kind]?.exts[0] ?? ''

  return [{id: ext.slice(1) || 'file', ext, label: KINDS[kind]?.label ?? 'File'}]
}


// An encoder's format as the dialog lists one
const asSave = f => ({id: f.id, ext: `.${f.ext}`, label: f.label, mime: f.mime})

// ...and the one a render is written in: uncompressed, whatever the browser can
// encode, so a bounce is the audio and not an approximation of it
export const WAV = asSave(findFormat('wav'))


// Which of them an item already is, so Export offers that first and a plain
// copy costs no encode at all
export const formatOf = (list, path) =>
  list.find(f => f.ext && path.toLowerCase().endsWith(f.ext)) ?? list[0]


// A name under one of them.  Whatever extension was typed is replaced rather
// than appended: "Growl.wav" saved as a document is "Growl.skwerl-wt", not
// "Growl.wav.skwerl-wt".
export function withExt(name, fmt, all) {
  const bare = all.reduce((s, f) =>
    f.ext && s.toLowerCase().endsWith(f.ext) ? s.slice(0, -f.ext.length) : s,
  name.trim())

  return bare + (fmt?.ext ?? '')
}
