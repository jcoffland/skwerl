// Click selection over a list: what plain, Ctrl and Shift clicks leave picked
// (see src/components/pickList.js).  The mixin is plain methods over plain
// state, so it runs here without Vue -- the view it would be mixed into is
// stood up by hand below.
//
//   node test/picks.js
import pickList from '../src/components/pickList.js'

let failed = 0

const check = (label, got, want) => {
  const ok = JSON.stringify(got) == JSON.stringify(want)
  if (!ok) failed++
  console.log(`  ${label.padEnd(48)} ${ok ? 'ok' : 'FAILED'} ` +
    JSON.stringify(got))
  if (!ok) console.log(`  ${''.padEnd(48)} wanted ${JSON.stringify(want)}`)
}


// A view mixing pickList in: its data, its methods bound to it, and its
// computeds as the getters Vue would make of them
function view(keys) {
  const v = {...pickList.data(), pickKey: x => x.key}
  v.pickable = keys.map(key => ({key}))

  for (const [name, fn] of Object.entries(pickList.methods))
    v[name] = fn.bind(v)

  for (const [name, fn] of Object.entries(pickList.computed))
    Object.defineProperty(v, name, {get: fn.bind(v)})

  return v
}

const at    = (v, key) => v.pickable.find(x => x.key == key)
const click = (v, key, e) => v.pick(at(v, key), e)
const keys  = v => v.picks.map(p => p.key)

const CTRL  = {ctrlKey: true}
const CMD   = {metaKey: true}
const SHIFT = {shiftKey: true}


console.log('a plain click')
{
  const v = view(['a', 'b', 'c', 'd'])
  click(v, 'b')
  check('picks the one', keys(v), ['b'])
  check('and focuses it', v.focused.key, 'b')
  click(v, 'd')
  check('and replaces what was picked', keys(v), ['d'])
}

console.log('\nCtrl')
{
  const v = view(['a', 'b', 'c', 'd'])
  click(v, 'b')
  click(v, 'd', CTRL)
  check('adds', keys(v), ['b', 'd'])
  click(v, 'a', CMD)
  check('Cmd is the same key', keys(v), ['a', 'b', 'd'])
  check('and the list stays in view order', keys(v), ['a', 'b', 'd'])
  click(v, 'b', CTRL)
  check('a second click takes it back off', keys(v), ['a', 'd'])
  check('what is left is what the focus falls back to', v.focused.key, 'd')
}

console.log('\nShift')
{
  const v = view(['a', 'b', 'c', 'd'])
  click(v, 'b')
  click(v, 'd', SHIFT)
  check('runs from the anchor', keys(v), ['b', 'c', 'd'])
  click(v, 'a', SHIFT)
  check('and re-runs from the same one, either way', keys(v), ['a', 'b'])
  check('the anchor does not move', v.anchorKey, 'b')
  check('but the focus follows the click', v.focusKey, 'a')
}

{
  const v = view(['a', 'b', 'c'])
  click(v, 'c', SHIFT)
  check('with no anchor it is a plain click', keys(v), ['c'])
}

{
  const v = view(['a', 'b', 'c'])
  click(v, 'a')
  v.pickable = [{key: 'x'}]              // the folder it was in closed
  click(v, 'x', SHIFT)
  check('a range against a gone anchor leaves the picks', keys(v), ['a'])
}

console.log('\nout of the list')
{
  const v = view(['a', 'b'])
  click(v, 'a')
  v.pickable = [{key: 'b'}]              // 'a' is no longer shown
  click(v, 'b', CTRL)
  check('a pick the list has lost is kept, and sorts last',
    keys(v), ['b', 'a'])
}

console.log('\nafter acting on them')
{
  const v = view(['a', 'b', 'c'])
  click(v, 'a')
  click(v, 'c', CTRL)
  v.dropPicks([at(v, 'a')])
  check('what was deleted goes', keys(v), ['c'])
  v.dropPicks([at(v, 'c')])
  check('and the last one takes the anchor with it',
    [keys(v), v.anchorKey, v.focusKey], [[], null, null])
}

{
  const v = view(['a', 'b'])
  click(v, 'a')
  click(v, 'b', CTRL)
  v.pickOnly(at(v, 'b'))
  check('pickOnly replaces the lot', keys(v), ['b'])
  v.pickOnly(null)
  check('and nothing clears it', [keys(v), v.focusKey], [[], null])
}

console.log(failed ? `\n${failed} FAILED` : '\nAll passed')
process.exit(failed ? 1 : 0)
