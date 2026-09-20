import {KINDS} from './MediaRegistry.js'
import {formats as audioFormats} from './encode.js'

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

export const AUDIO = new Set(['sample', 'recording'])


// Audio is asked of the browser rather than listed: which codecs a machine can
// encode is the machine's own answer, and it depends on the rate (see
// encode.formats).
export async function saveFormats(kind, rate = 48000, channels = 2) {
  if (kind == 'wavetable') return WAVETABLE
  if (kind == 'curve')     return CURVE

  if (AUDIO.has(kind))
    return (await audioFormats(rate, channels)).map(f =>
      ({id: f.id, ext: `.${f.ext}`, label: f.label, mime: f.mime}))

  const ext = KINDS[kind]?.exts[0] ?? ''

  return [{id: ext.slice(1) || 'file', ext, label: KINDS[kind]?.label ?? 'File'}]
}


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
