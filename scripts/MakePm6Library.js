// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The shipped PM-6 library, from a folder of DX7 bulk dumps (docs/PM6.md):
// one `.skwerl-pm6` per PRESET, in a folder for its type, named after the bank
// it came from and itself -- `Brass/ROM1A BRASS 1.skwerl-pm6`.
//
// A preset found in several banks is kept once, from the first -- equal meaning
// equal once read, so two dumps that differ only in junk bits are one preset.
// The factory banks (ROM*) go first, so their presets carry their names; then
// the rest by file name.  INIT VOICE is dropped wherever it is, and so is a
// preset that makes no sound -- a blank, a corrupt one, or a bank's credits
// spelled out in its names.
//
// A DX7 preset says nothing about what it is, so its type is guessed from its
// name: the first of TYPES whose pattern matches.  What no pattern places was
// classified once by judgment -- its name, the bank it came from and its
// sound's parameters, read preset by preset -- and is looked up in
// pm6Types.json by `<bank> <index in it> <name>`.  What neither places --
// copies of INIT VOICE, a tuning tone -- is not shipped.
//
//   node scripts/MakePm6Library.js <folder of .syx> [media/pm6]
import fs   from 'fs'
import path from 'path'
import Syx, {initPreset} from '../src/algo/SyxFile.js'
import {pm6File} from '../src/engine/pm6File.js'
import {isCarrier, scaleOut} from '../src/algo/dx7.js'

// First match wins, so the specific go before the general: a cowbell before a
// bell, an electric piano before a piano, a bassoon before a bass, a
// harpsichord before a harp
const TYPES = [
  ['Other',      /INIT ?VOICE/],
  ['Percussion', /COW ?BELL|WOOD ?BLOCK|TEMPLE ?BLOCK|AGOGO|TIMBAL/],
  ['Mallets',    /MARIMB|MRMBA|VIBE|VIBRA/],
  ['Mallets',    /XYLO|KALIMBA|KLMBA|STE?E?L ?DR|MALLET/],
  ['Mallets',    /BALAFON|MBIRA|BAROOMBA|BAMBOO MAR/],
  ['Keys',       /E\.? ?PIANO|E\.? ?PNO|E[LP]\.? ?PN|\bEP\b|ELEC|ELPIAN|RHOD/],
  ['Keys',       /\bRDS\b|ROADS|WURL|WRLI|PIANET/],
  ['Keys',       /CLAV|\bCLV|HARPSI|HPSCD|HRPSCD/],
  ['Keys',       /CEMBAL|TINE|DX ?PNO|\bCP ?\d|\.CP\b/],
  ['Piano',      /PIANO|PNO|GRAND|HONK|\bPF\b|BECHSTEIN|STEINWAY|AC\.? ?PN/],
  ['Organ',      /ORG|HAMMOND|PIPE|CHURCH|\bB-?3\b|LESLIE|CAL+IOPE|ACCORD/],
  ['Organ',      /HARMONIUM/],
  ['Woodwind',   /FLUT|\bFLT|\bFL\b|\bFL\.|CLAR/],
  ['Woodwind',   /\bCLA\b|OBOE|BASSOON|\bBSN|SAX/],
  ['Woodwind',   /PICCOLO|RECORDER|\bPAN\b|SHAKU|WHISTLE|OCARINA|BAGPIPE/],
  ['Woodwind',   /HARMONICA|MELOD|AULOS|ENGL.*HORN|REED/],
  ['Brass',      /BRASS|BRAAS|\bBRS|BRAS\d|TRUMP|\bTRP|\bTPT|HORN|\bHRN|TROMB/],
  ['Brass',      /BONES?\b|TUBA|\bTBS|FANFARE|BUGLE|FLUGEL|CORNET/],
  ['Strings',    /STRING|STRG|STRNG|\bSTG|\bSTR\b|\bSTRS|STRYK|VIOLIN|\bVLN/],
  ['Strings',    /VIOLA|CELL[OI]|ORCHES|\bORCH|PIZZ|FIDDLE|ENSEMB|CONTRAB/],
  ['Strings',    /ARCO|QUARTET/],
  ['Guitar',     /GUITAR|\bGUIT|\bGTR|\bGT\b|\bDIST|12 ?STR?|\bAXE|GHANDITAR/],
  ['Plucked',    /HARP|KOTO|SITAR|BANJO|MANDO|\bLUTE|SHAMI|PLUCK|PLUK|ZITHER/],
  ['Plucked',    /DULCI|UKUL|PIPA|BIWA|CHARANGO|[CZ]IMBAL|SANTUR/],
  ['Bass',       /BASS|\bBS\b|SLAP|\bBSS|\bBAS\b|BOTTOM/],
  ['Bells',      /BELL|CHIME|CELEST|GLOCK/],
  ['Bells',      /MUSIC ?BOX|TUBULAR|CARILLON|BIG ?BEN/],
  ['Percussion', /DRUM|DRM|SNARE|SNR|\bSN\b/],
  ['Percussion', /\bSD\b|\bBD\b|\bTD\b|KICK|\bTOMS?\b/],
  ['Percussion', /CYMBAL|HI-?HAT|\bHH\b|CRASH|CONGA|BONGO|TIMPANI|TIMP|PERC/],
  ['Percussion', /CLAP|TAMB|GONG|TABLA|\bLOG\b/],
  ['Percussion', /SHAKER|CLAVES|\bRIM|BLOC?K|BRUSH/],
  ['Vocal',      /VOICE|VOX|CHOIR|VOCAL|VOCOD/],
  ['Vocal',      /\bAAH|\bOOH|HUMAN|BEL ?CANT|AEIOU/],
  ['Effects',    /\bFX|SFX|EFFECT|NOISE|WIND|\bSEA\b|THUNDER|RAIN|BIRD|SPACE/],
  ['Effects',    /LASER|ZAP|EXPLO|HELI|UFO|SIREN|STORM|BOMB|SHOT|SCREAM|ALARM/],
  ['Effects',    /TRAIN|ENGINE|WATER|DROP|BEAM|BACKWARD|BKWDS|\bHIT\b|MONSTER/],
  ['Synth Lead', /LEAD|SOLO|MOOG|SQUARE|SQR|\bSAW|SYNC|\bMONO|WAH/],
  ['Synth Pad',  /\bPAD|SYNTH|\bSYN|WARM|SWEEP/],
  ['Synth Pad',  /ANALO|ANA ?LOG|ANLG|OB-?X|PROPH/],
  ['Synth Pad',  /PPG|\bJX|JUNO|FAIRL|VANGELIS|FM>ALOG|POLY|SOFT|ATMOS|GLASS/],
]

const JUDGED = JSON.parse(fs.readFileSync(
  new URL('./pm6Types.json', import.meta.url)))

const typeOf = (name, key) =>
  TYPES.find(([, re]) => re.test(name.toUpperCase()))?.[0] ?? JUDGED[key] ??
    'Other'

// Whether any carrier can get within 60dB of full level, in the EG's own
// microsteps: 3840 at full, 256 a doubling
const LOUD = 3840 - 60 / 6.02 * 256

const audible = p => p.ops.some((o, op) => isCarrier(p.algorithm, op) &&
  LOUD < ((scaleOut(Math.max(...o.eg.levels)) >> 1) << 6) +
    (scaleOut(o.level) << 5) - 4256)


// A preset's name as a file name: runs of spaces closed up, and nothing a path
// would read as a folder or a store would refuse
const fileName = name =>
  name.replace(/\s+/g, ' ').replace(/[\\/:*?"<>|]/g, '-').trim() || 'Untitled'


const [src, out = 'media/pm6'] = process.argv.slice(2)
if (!src) {
  console.log('usage: node scripts/MakePm6Library.js <folder of .syx> [out]')
  process.exit(1)
}

const rom   = f => /^rom/i.test(f) ? 0 : 1
const files = fs.readdirSync(src).filter(f => /\.syx$/i.test(f))
  .sort((a, b) => rom(a) - rom(b) || (b < a) - (a < b))
const seen  = new Set([JSON.stringify(initPreset())])
const types = {}
let dropped = 0

for (const f of files) {
  let presets
  try {presets = Syx.parse(fs.readFileSync(path.join(src, f))).presets}
  catch (e) {
    console.log(`${f}: ${e}`)
    continue
  }

  for (const [i, v] of presets.entries()) {
    const key = JSON.stringify(v)
    if (seen.has(key)) continue
    seen.add(key)

    const bank = path.parse(f).name
    const type = typeOf(v.name, `${bank} ${i} ${fileName(v.name)}`)
    if (type == 'Other' || !audible(v)) {
      dropped++
      continue
    }
    const dir  = path.join(out, type)
    const stem = `${bank} ${fileName(v.name)}`
    fs.mkdirSync(dir, {recursive: true})

    // Two presets of one bank under one name are two files
    let name = stem
    for (let n = 2; fs.existsSync(path.join(dir, name + '.skwerl-pm6')); n++)
      name = `${stem} (${n})`

    fs.writeFileSync(path.join(dir, name + '.skwerl-pm6'), pm6File([v]))
    types[type] = (types[type] ?? 0) + 1
  }
}

const total = Object.values(types).reduce((a, b) => a + b, 0)
console.log(`${files.length} banks, ${total} presets -> ${out}, ${dropped} ` +
  'dropped')
for (const [t, n] of Object.entries(types).sort()) console.log(`  ${t}: ${n}`)
