import registry, {parse, stemName} from './MediaRegistry.js'
import Syx from '../algo/SyxFile.js'

// PM-6 presets on file: either a `.skwerl-pm6`, the preset documents as JSON,
// which is what a bank is KEPT as, or a DX7 `.syx` read as it is.  Both live
// under the `pm6` kind, and only the extension tells them apart (see
// docs/PM6.md, "The media kind").

export const PM6_EXT = '.skwerl-pm6'

export const isPm6Doc = path => !!path && path.endsWith(PM6_EXT)

export const pm6File = presets => JSON.stringify({pm6: 1, presets}) + '\n'


export async function readPresets(uri) {
  if (isPm6Doc(parse(uri).path)) return (await registry.json(uri)).presets ?? []
  return Syx.parse(await registry.bytes(uri)).presets
}


// The PM-6 banks a file fills: one per preset it holds, each playing its own
// -- one for a library preset, 32 for a DX7 bank dump
export async function banksOf(uri, name = stemName(parse(uri).path)) {
  const n = (await readPresets(uri)).length
  return Array.from({length: Math.max(1, n)},
    (_, preset) => ({src: uri, name, preset}))
}
