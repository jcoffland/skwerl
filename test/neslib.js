// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The shipped NES Instrument library (docs/NES_Instrument.md): a preset a
// file, media/nes/<Set>/<Name>, a game's in media/nes/Games/<Game>/ -- every
// one already in the shape this build writes, named for what it holds, and
// making a sound when played.
//
//   test/build.sh && node test/neslib.js
import {existsSync, readFileSync, readdirSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {driver}      from './lib/driver.js'
import {WORK}        from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {presetsOf, nesFile} = await import(join(WORK, 'algo/nesInst.js'))

const ROOT  = join(dirname(fileURLToPath(import.meta.url)), '../media/nes')
const SETS  = {'Free NES Music Pack': 43, 'Skwerl': 10}
// The games are gitignored (on the site only), so checked where they are
const HAS   = existsSync(join(ROOT, 'Games'))
const GAMES = !HAS ? {} : {'Castlevania': 104, 'Castlevania II': 153,
  'Double Dragon': 50, 'Duck Hunt': 16, 'Mega Man': 100, 'Metroid': 42,
  'Punch-Out!!': 66, 'Super Mario Bros': 30, 'Tetris': 40, 'Tetris 2': 105}

const read = dir => readdirSync(join(ROOT, dir)).map(file => ({dir, file,
  text: readFileSync(join(ROOT, dir, file), 'utf8')}))
const files = [...Object.keys(SETS), ...Object.keys(GAMES)
  .map(g => `Games/${g}`)].flatMap(read)


same('a folder a set, and the games', readdirSync(ROOT).sort(),
  [...Object.keys(SETS), ...(HAS ? ['Games'] : [])].sort())
same('...a folder a game', HAS ? readdirSync(join(ROOT, 'Games')).sort() : [],
  Object.keys(GAMES).sort())
same('...each as many as it should hold', [...Object.keys(SETS),
  ...Object.keys(GAMES).map(g => `Games/${g}`)].map(d =>
  files.filter(f => f.dir == d).length),
[...Object.values(SETS), ...Object.values(GAMES)])

const all = files.map(f => ({...f, p: presetsOf(JSON.parse(f.text))[0]}))
const odd = all.filter(({file, text, p}) => nesFile(p) != text ||
  file != `${p.name.replace(/\//g, '-')}.skwerl-nes`)
same('each one as written, under its name', odd.map(f => f.file), [])


// Played for a sixth of a second at C4: anything that never sounds is broken
const quiet = []
for (const {dir, file, p} of all) {
  const d = await driver('NESInstrument', {gate: 1, vel: 1, freq: 261.63})
  d.comp.onEdit({data: {banks: [p], bank: 0}})
  const out = d.run(64)[0]
  if (!(0.02 < out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))
    quiet.push(`${dir}/${file}`)
}
same('every one sounds', quiet, [])
check('...out of all of them', all.length == files.length, all.length)


// A preview's note: rendered, sounding, and over once the instrument is --
// every one of them over before the preview's limit
{
  const {renderNote} = await import(join(WORK, 'engine/nesAudition.js'))
  const endless = all.filter(({p}) => 2.9 * 48000 < renderNote(p).length)
    .map(f => `${f.dir}/${f.file}`)
  same('every preview\'s note ends', endless, [])

  const kick = all.find(f => f.dir == 'Skwerl' &&
    f.file == 'Kick.skwerl-nes').p
  const out  = renderNote(kick, {hold: 0.2, most: 3})
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  check('a preview\'s note sounds and ends before its limit',
    0.05 < peak && out.length < 1.5 * 48000,
    `${peak.toFixed(2)} peak, ${(out.length / 48000).toFixed(2)}s`)
}


done('neslib')
