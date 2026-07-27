import fs   from 'fs'
import path from 'path'
import WaveTable, {defaultFrames} from '../src/algo/WaveTable.js'

// Writes the built-in wavetables into the media directory as standard WAVs, so
// they can be browsed and re-selected like any other table.  The media tree is
// large and unversioned, so this regenerates them after a fresh checkout:
//
//   npm run default-tables
//
// Wavetable.js still falls back to these same frames when a component has no
// table at all, so the file is for getting back to them, not for booting.

const ROOT = process.env.SKWERL_MEDIA || process.cwd()
const DIR  = path.join(ROOT, 'wavetables', 'skwerl')

const TABLES = {
  'Default': defaultFrames(),      // sine -> triangle -> square -> saw
}

fs.mkdirSync(DIR, {recursive: true})

for (const [name, frames] of Object.entries(TABLES)) {
  const file = path.join(DIR, `${name}.wav`)
  fs.writeFileSync(file, WaveTable.framesToWav(frames, 2048))
  console.log(`${file}  ${frames.length / 2048} frames`)
}
