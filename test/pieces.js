// A clip described rather than held.
//
// The list is checked against a plain array doing the same edits, which is the
// only oracle worth having: whatever the pieces say the clip is, resolving them
// has to give back exactly what a buffer would have after the same operations.
// Reverse and its own inverse are where a piece table goes wrong -- a piece
// split after it was flipped reads from the wrong end, and nothing about the
// length or the piece count shows it.
//
//   node test/pieces.js      (regenerate test/.work first: test/build.sh)
import PieceList, {SILENCE, piece} from './.work/algo/PieceList.js'
import * as edit from './.work/algo/pieceEdit.js'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// --- The oracle -------------------------------------------------------------
// One source: sample i is i.  So resolving a piece list gives back the ORIGINAL
// positions in the order they are now read, and any mistake in the mapping is a
// number out of place rather than a difference you have to measure.
const N    = 1000
const base = Float32Array.from({length: N}, (_, i) => i)

// What the list says the clip is
const resolve = list => {
  const out = new Float32Array(list.length)
  let at = 0

  for (const s of list.spans(0, list.length)) {
    for (let i = 0; i < s.len; i++) {
      const v = s.src == SILENCE ? 0
        : base[s.reverse ? s.at + s.len - 1 - i : s.at + i]

      out[at + i] = (s.invert ? -v : v) * s.gain
    }

    at += s.len
  }

  return out
}

// ...and the same edits done to a plain array
const arr = {
  splice(a, at, del, ins) {
    const out = new Float32Array(a.length - del + ins.length)

    out.set(a.subarray(0, at))
    out.set(ins, at)
    out.set(a.subarray(at + del), at + ins.length)

    return out
  },
}


const same = (a, b) => a.length == b.length &&
  a.every((v, i) => Math.abs(v - b[i]) < 1e-4)


// --- One source, whole ------------------------------------------------------
const list = PieceList.over('base', N)

check('a list over a whole source is that source',
  same([...resolve(list)], [...base]), `${list.length} samples`)


// --- Delete -----------------------------------------------------------------
{
  const l = PieceList.over('base', N)
  l.do(edit.deleteOp(300, 200), 'delete')

  const want = arr.splice(base, 300, 200, new Float32Array(0))

  check('a delete takes that stretch out',
    same([...resolve(l)], [...want]), `${l.length} of ${N}`)

  check('...and is one piece surgery, not a copy', l.pieces.length == 2,
    `${l.pieces.length} pieces`)

  l.undo()
  check('...and undo puts it back exactly', same([...resolve(l)], [...base]))

  l.redo()
  check('...and redo takes it out again', same([...resolve(l)], [...want]))
}


// --- Silence ----------------------------------------------------------------
{
  const l = PieceList.over('base', N)
  l.do(edit.silenceOp(l, 100, 50), 'silence')

  const want = base.slice()
  want.fill(0, 100, 150)

  check('silence is a stretch of nothing', same([...resolve(l)], [...want]))
  l.undo()
  check('...and it comes back', same([...resolve(l)], [...base]))
}


// --- Reverse ----------------------------------------------------------------
{
  const want = base.slice()
  want.set(base.slice(200, 500).reverse(), 200)

  const l = PieceList.over('base', N)
  l.do(edit.reverseOp(l, 200, 300), 'reverse')

  check('a reverse turns the range round', same([...resolve(l)], [...want]))

  // Twice is where it started, which is what a wrongly split reversed piece
  // gets wrong without changing the length
  l.do(edit.reverseOp(l, 200, 300), 'reverse')
  check('...and twice is where it started', same([...resolve(l)], [...base]))

  l.undo()
  l.undo()
  check('...and undo unwinds both', same([...resolve(l)], [...base]))
}


// A reverse then a cut THROUGH it: the split has to read from the far end
{
  const l = PieceList.over('base', N)
  l.do(edit.reverseOp(l, 0, N), 'reverse')
  l.do(edit.deleteOp(100, 300), 'delete')

  const flipped = [...base].reverse()
  const want = [...flipped.slice(0, 100), ...flipped.slice(400)]

  check('a cut through a reversed piece splits it the right way',
    same([...resolve(l)], want), `${l.length} of ${want.length}`)
}


// --- Gain and invert ---------------------------------------------------------
{
  const l = PieceList.over('base', N)
  l.do(edit.gainOp(l, 0, N, -6), 'gain')

  const g = Math.pow(10, -6 / 20)
  check('a gain is a number on the pieces',
    Math.abs(resolve(l)[500] - base[500] * g) < 1e-3 &&
    l.pieces.length == 1, `${l.pieces.length} pieces`)

  // Twice is both, not the second one: this is an EDIT, not a value the clip
  // is set to (see waveParams.js for the ones that are)
  l.do(edit.gainOp(l, 0, N, -6), 'gain')
  check('...and two gains are the two of them',
    Math.abs(resolve(l)[500] - base[500] * g * g) < 1e-3)

  l.undo()
  check('...and undo takes back exactly one',
    Math.abs(resolve(l)[500] - base[500] * g) < 1e-3)

  l.do(edit.invertOp(l, 0, 100), 'invert')
  check('an invert flips the range',
    Math.abs(resolve(l)[50] + base[50] * g) < 1e-3)

  l.do(edit.invertOp(l, 0, 100), 'invert')
  check('...and twice is where it started',
    Math.abs(resolve(l)[50] - base[50] * g) < 1e-3)
}


// --- Trim, copy and paste ----------------------------------------------------
{
  const l = PieceList.over('base', N)
  l.do(edit.trimOps(l, 400, 100), 'trim')

  check('a trim keeps what was selected',
    same([...resolve(l)], [...base.slice(400, 500)]), `${l.length} samples`)
}

{
  const l    = PieceList.over('base', N)
  const held = edit.copyPieces(l, 0, 100)

  l.do(edit.pasteOp(500, held), 'paste')

  const want = [...base.slice(0, 500), ...base.slice(0, 100),
    ...base.slice(500)]

  check('a copy is pieces, and pasting them is exact',
    same([...resolve(l)], want), `${l.length} of ${want.length}`)

  check('...and the copy still holds after the clip changed',
    held.length == 1 && held[0].len == 100)
}


// --- A long session ----------------------------------------------------------
// Every edit against a plain array doing the same thing, then the whole lot
// undone.  This is where a piece table that is nearly right stops being right.
{
  const l = PieceList.over('base', N)
  let want = base.slice()
  let seed = 12345
  const rnd = n => Math.floor((seed = (seed * 1103515245 + 12345) % 2147483648) /
    2147483648 * n)

  const flat = a => [...a]
  let ops = 0

  for (let step = 0; step < 200; step++) {
    const len = l.length
    if (len < 20) break

    const at  = rnd(len - 10)
    const n   = 1 + rnd(Math.min(200, len - at))

    switch (step % 5) {
    case 0:
      l.do(edit.deleteOp(at, n), 'delete')
      want = arr.splice(want, at, n, new Float32Array(0))
      break

    case 1:
      l.do(edit.silenceOp(l, at, n), 'silence')
      want = want.slice()
      want.fill(0, at, at + n)
      break

    case 2: {
      l.do(edit.reverseOp(l, at, n), 'reverse')
      const w = want.slice()
      w.set(want.slice(at, at + n).reverse(), at)
      want = w
      break
    }

    case 3: {
      l.do(edit.invertOp(l, at, n), 'invert')
      const w = want.slice()
      for (let i = at; i < at + n; i++) w[i] = -w[i]
      want = w
      break
    }

    default: {
      const held = edit.copyPieces(l, at, n)
      const to   = rnd(l.length)

      l.do(edit.pasteOp(to, held), 'paste')
      want = arr.splice(want, to, 0, want.slice(at, at + n))
      break
    }
    }

    ops++

    if (!same(flat(resolve(l)), flat(want))) {
      check(`edit ${ops} (${step % 5}) matches a plain buffer`, false,
        `${l.length} vs ${want.length}`)
      break
    }
  }

  check(`${ops} edits all match a plain buffer`, ops == 200, `${ops} of 200`)
  check('...without the list growing a piece per edit',
    l.pieces.length < ops, `${l.pieces.length} pieces after ${ops} edits`)

  while (l.canUndo) l.undo()

  check('...and undoing every one is back to the start',
    same([...resolve(l)], [...base]), `${l.length} of ${N}`)
}


// --- Tidying ------------------------------------------------------------------
{
  const l = PieceList.over('base', N)

  // A cut and its undo must not leave the list in two halves for ever
  l.do(edit.deleteOp(500, 100), 'delete')
  l.undo()

  check('a cut put back is one piece again', l.pieces.length == 1,
    `${l.pieces.length} pieces`)

  // ...and two pieces that were never one are left alone
  const two = new PieceList([piece('base', 0, 10), piece('base', 50, 10)])
  check('...while two that were not are left alone', two.pieces.length == 2)
}


console.log(failed ? `\npieces: ${failed} FAILED` : '\npieces ok')
process.exit(failed ? 1 : 0)
