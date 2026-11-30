// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The editor base's gestures -- the selection, travel, move and copy, the region,
// the sweep, the clipboard, the arrows, Esc -- driven through a host with no
// canvas, for notes, a sequence's events and a curve's points (see
// ui/editor/ItemEdit.js, ui/kinds/note/noteEdit.js, ui/kinds/seq/seqEdit.js,
// ui/kinds/curve/curveEdit.js).
//
//   node test/itemedit.js
import {NoteEdit} from '../src/ui/kinds/note/noteEdit.js'
import {SeqEdit, cut} from '../src/ui/kinds/seq/seqEdit.js'
import {CurveEdit, deleteSpan, insertSpan, duplicateSpan}
  from '../src/ui/kinds/curve/curveEdit.js'
import {Lane} from '../src/ui/kinds/Lane.js'
import {check, same, done} from './lib/check.js'

const near = (a, b) => Math.abs(a - b) < 1e-6
const ev   = (o = {}) => ({shiftKey: false, ctrlKey: false, altKey: false,
  metaKey: false, preventDefault() {}, stopPropagation() {}, ...o})

// A pointer gesture: press, moves on the way, release
function drag(ed, x0, y0, x1, y1, e = {}, i = 0) {
  ed.down(ev(e), x0, y0, i)
  for (let k = 1; k <= 4; k++)
    ed.move(ev(e), x0 + (x1 - x0) * k / 4, y0 + (y1 - y0) * k / 4)
  ed.up()
}


// --- notes --------------------------------------------------------------------
// 100px a beat, a row 10px a pitch, snapped to a sixteenth
function noteHost(notes) {
  const host = {
    notes, commits: [], tool: 'point', snap: 0.25, barBeats: 4, expr: 'vel',
    items: () => host.notes,
    mapOf: () => ({xOf: b => b * 100, tOf: x => x / 100,
      yOf: n => (127 - n) * 10, cOf: y => 127 - Math.floor(y / 10), ch: 10,
      snapT: (t, e, round = Math.round) =>
        e?.altKey ? t : round(t / 0.25) * 0.25,
      top: 0, bottom: 1280, left: 0, right: 1e6}),
    commit(edits, desc) {
      host.commits.push({edits, desc})
      host.notes = edits[0].now
    },
    preview() {}, redraw() {}, audition() {},
    pasteAt: () => 2, snapPitch: n => n, exprVal: () => 0.5,
  }
  return host
}

const y = n => (127 - n) * 10 + 5     // the middle of pitch n's row


console.log('notes: a press, a drag, a release')
{
  const h  = noteHost([{t: 0, dur: 1, note: 60}, {t: 2, dur: 1, note: 62}])
  const ed = new NoteEdit(h)

  drag(ed, 50, y(60), 152, y(62))
  const c = h.commits.at(-1)
  check('a drag moves the note, snapped by its start',
    c?.desc == 'move notes' && near(h.notes[0].t, 1) && h.notes[0].note == 62)
  check('...the inverse is the list the drag started from',
    c.edits[0].was[0].t == 0 && c.edits[0].was[0].note == 60)
  check('...and what was committed is what is read until the echo',
    ed.now(0) === h.notes)

  const n = h.commits.length
  ed.down(ev(), 150, y(62), 0)
  ed.move(ev(), 151, y(62))
  ed.up()
  check('a click that did not travel is not an edit', h.commits.length == n)
  check('...it selects what it was on', ed.picks(0).join() == '0')

  drag(ed, 150, y(62), 350, y(62), {ctrlKey: true})
  check('Ctrl-drag copies, the originals left where they are',
    h.notes.length == 3 && h.notes[0].t == 1 && h.notes[2].t == 3)
  check('...and the copy is what is selected after', ed.picks(0).join() == '2')
}


console.log('\nnotes: the region, the sweep, the keys')
{
  const h  = noteHost([{t: 0, dur: 1, note: 60}, {t: 2, dur: 1, note: 60},
    {t: 4, dur: 1, note: 64}])
  const ed = new NoteEdit(h)

  drag(ed, 10, y(61), 350, y(59))
  check('a band over empty space selects what it covers',
    ed.picks(0).join() == '0,1')
  check('...and goes once it is let go, what it took left selected', !ed.sel)

  h.tool = 'time'
  drag(ed, 150, y(70), 450, y(70))
  check('a Time drag takes every pitch in the span',
    ed.sel.time && ed.picks(0).join() == '1,2')

  h.tool = 'erase'
  drag(ed, 250, y(60), 251, y(60))
  check('Erase takes what it touches, as one step',
    h.notes.length == 2 && h.commits.at(-1).desc == 'erase notes')

  h.tool = 'cut'
  drag(ed, 50, y(60), 51, y(60))
  check('Cut splits a note at the snap',
    h.notes.length == 3 && near(h.notes[0].dur, 0.5) && near(h.notes[1].t, 0.5))

  h.tool = 'point'
  ed.setPicks(0, new Set([0]))
  ed.key(ev({key: 'ArrowUp'}))
  check('an arrow nudges a semitone', h.notes[0].note == 61)
  ed.key(ev({key: 'ArrowRight', shiftKey: true}))
  check('...and Shift moves by a bar', h.notes[0].t == 4)

  ed.key(ev({key: 'c', ctrlKey: true}))
  ed.key(ev({key: 'v', ctrlKey: true}))
  check('a paste lands where the host says, selected',
    h.notes.length == 4 && h.notes[3].t == 2 && ed.picks(0).join() == '3')

  ed.key(ev({key: 'Delete'}))
  check('Delete takes the selection', h.notes.length == 3)

  ed.setPicks(0, new Set([0]))
  check('Escape drops the selection', ed.key(ev({key: 'Escape'})) &&
    !ed.count() && !ed.sel)
  check('...and with nothing to drop lets the key go', !ed.key(ev({key: 'Escape'})))
}


console.log('\nnotes: drawing and resizing')
{
  const h  = noteHost([{t: 0, dur: 1, note: 60}])
  const ed = new NoteEdit(h)

  h.tool = 'draw'
  drag(ed, 210, y(65), 390, y(65))
  check('Draw writes a note sized by the drag',
    h.notes.length == 2 && h.notes[1].t == 2 && near(h.notes[1].dur, 2) &&
    h.commits.at(-1).desc == 'add note')

  h.tool = 'point'
  drag(ed, 98, y(60), 148, y(60))
  check('an end resizes, snapped', near(h.notes[0].dur, 1.5) &&
    h.commits.at(-1).desc == 'resize notes')

  const n = h.commits.length
  ed.down(ev(), 147, y(60), 0)
  ed.move(ev(), 149, y(60))
  ed.up()
  check('...and a click on an end is not an edit', h.commits.length == n)

  // Onto, or past, the other end: no shorter than a grid step, where it used
  // to snap to a 64th that reads as no note at all (Joseph, 2026-10-06)
  drag(ed, 148, y(60), 2, y(60))
  check('an end pulled onto the other stops a grid step short of it',
    h.notes[0].t == 0 && near(h.notes[0].dur, 0.25), `${h.notes[0].dur}`)
  drag(ed, 22, y(60), 100, y(60))
  drag(ed, 2, y(60), 98, y(60))
  check('...from either end', near(h.notes[0].t, 0.75) &&
    near(h.notes[0].dur, 0.25), `${h.notes[0].t} ${h.notes[0].dur}`)
  drag(ed, 77, y(60), 2, y(60))             // back to a beat from 0

  // Narrower than two handles, a note is all body: moved, never resized
  const thin = new NoteEdit(noteHost([{t: 0, dur: 0.1, note: 60}]))
  check('a note of 10px has no ends', [0, 5, 10].every(x =>
    thin.hit(0, x, y(60))?.edge === null))

  // The Pointer's double-click writes one a step long, from the step it is in;
  // on a note it is a double-click on an object, and writes nothing
  ed.dbl(ev(), 290, y(67), 0)
  check('a double-click writes a note', h.notes.length == 3 &&
    h.notes[2].t == 2.75 && h.notes[2].note == 67 && h.notes[2].dur == 0.25 &&
    ed.picks(0).join() == '2')
  ed.dbl(ev(), 50, y(60), 0)
  check('...but not over one', h.notes.length == 3)

  h.tool = 'draw'
  ed.dbl(ev(), 600, y(67), 0)
  check('...and only for the Pointer', h.notes.length == 3)
}


console.log('\nnotes: a clip that loops')
{
  // A lane's map folds a time round back onto the first, so a note is drawn --
  // and taken -- in every repeat (see NoteUI.mapOf)
  const h = noteHost([{t: 0.5, dur: 1, note: 60}])
  const flat = h.mapOf
  h.mapOf = () => ({...flat(), tOf: x => (x / 100) % 4})
  const ed = new NoteEdit(h)

  check('a note is hit in the first time round', ed.hit(0, 100, y(60))?.k == 0)
  check('...and in the second, where it is drawn again',
    ed.hit(0, 500, y(60))?.k == 0)
  check('...by its end there too', ed.hit(0, 548, y(60))?.edge == 'r')
}


// --- a sequence's events ------------------------------------------------------
// One row 100px tall, velocity up it: 100px a beat, snapped to a sixteenth
function seqHost(notes) {
  const host = noteHost(notes)
  const flat = host.mapOf
  host.mapOf = () => ({...flat(), yOf: v => (1 - v) * 100, ch: 0,
    cOf: y => Math.max(0, Math.min(1, 1 - y / 100)), top: 0, bottom: 100})
  return host
}


console.log('\na sequence: its events')
{
  const h  = seqHost([{t: 0, dur: 1, vel: 0.2}, {t: 2, dur: 1, vel: 1}])
  const ed = new SeqEdit(h)

  check('an event is taken anywhere up its column', ed.hit(0, 50, 5)?.k == 0 &&
    ed.hit(0, 50, 95)?.k == 0 && ed.hit(0, 150, 50) == null)

  drag(ed, 250, 50, 250, 20)
  check('a drag up and down is how hard', near(h.notes[1].vel, 1) &&
    h.notes[1].t == 2)
  drag(ed, 250, 50, 250, 80)
  check('...held to 0-1', near(h.notes[1].vel, 0.7), `${h.notes[1].vel}`)

  // Moved onto the start of the other, the moved one wins: two starting
  // together are one, and it is the one the edit put there
  drag(ed, 250, 50, 50, 50)
  check('two starting together are one, the one moved there',
    h.notes.length == 1 && near(h.notes[0].vel, 0.7), JSON.stringify(h.notes))

  h.tool = 'draw'
  drag(ed, 110, 25, 110, 25)
  check('Draw writes one as tall as the press is high',
    h.notes.length == 2 && near(h.notes[1].vel, 0.75) && h.notes[1].t == 1)

  h.tool = 'point'
  drag(ed, 110, 50, 60, 50)
  check('one moved inside another cuts it where it starts',
    near(h.notes[0].dur, 0.5) && h.notes[1].t == 0.5, JSON.stringify(h.notes))

  ed.dbl(ev(), 330, 90, 0)
  check('a double-click writes one too', h.notes.length == 3 &&
    h.notes[2].t == 3.25 && near(h.notes[2].vel, 0.1))

  ed.picked = new Map([[0, new Set([0])]])
  ed.key(ev({key: 'ArrowUp'}))
  check('an arrow up is a twentieth of the velocity',
    near(h.notes[0].vel, 0.75), `${h.notes[0].vel}`)
}


console.log('\na sequence: what is cut')
{
  const a = {t: 0, dur: 2, vel: 1}, b = {t: 1, dur: 1, vel: 0.5}
  const c = {t: 0, dur: 1, vel: 0.25}

  const over = cut([a, b])
  check('one reaching into the next is cut where it begins',
    over.length == 2 && over[0].dur == 1 && over[1].dur == 1)
  check('...and nothing else changes', over[1].vel == 0.5 && a.dur == 2)

  same('two starting together are the new one', cut([a, c], [a]), [c])
  same('...whichever order they are in', cut([c, a], [a]), [c])
  same('a list with nothing over is as it was', cut([c, b]), [c, b])
}


// --- a curve's points ---------------------------------------------------------
// One curve filling 1000 x 100 px, a grid of 1/8, snapped
function curveHost(points) {
  const host = {
    points, commits: [], tool: 'point', snap: true, gridDiv: 8, gridBase: 1,
    items: () => host.points,
    laneOf: () => new Lane({rect: {x: 0, y: 0, w: 1000, h: 100},
      points: ed.shown(0), selected: ed.focus?.k ?? null, bezier: true,
      snap: true, gridDiv: 8}),
    mapOf: () => {
      const L = host.laneOf()
      return {xOf: t => L.xOf(t), tOf: x => L.rawT(x), yOf: v => L.yOf(v),
        cOf: y => L.vOf(y), ch: 0,
        snapT: (t, e) => e?.altKey ? t : L.snapT(t),
        top: 0, bottom: 100, left: 0, right: 1000}
    },
    commit(edits, desc) {
      host.commits.push({edits, desc})
      host.points = edits[0].now
    },
    preview() {}, redraw() {}, pasteAt: () => 0.5, message() {},
  }
  const ed = new CurveEdit(host)
  return {host, ed}
}

const px = t => t * 1000, py = v => (1 - v) * 100


console.log('\na curve: its points')
{
  const {host: h, ed} = curveHost([{t: 0, v: 0}, {t: 0.25, v: 0.5},
    {t: 0.5, v: 0.5}, {t: 1, v: 1}])

  drag(ed, px(0.25), py(0.5), px(0.375), py(0.75))
  check('a point moves, snapped', near(h.points[1].t, 0.375) &&
    near(h.points[1].v, 0.75))

  drag(ed, px(0.375), py(0.75), px(0.9), py(0.75))
  check('...but not past a neighbour it does not carry',
    h.points[1].t < h.points[2].t)

  drag(ed, px(0), py(0), px(0.25), py(0.25))
  check('an endpoint moves in value alone', h.points[0].t == 0 &&
    near(h.points[0].v, 0.25))

  const n = h.points.length
  ed.setPicks(0, new Set([0, 3]))
  ed.key(ev({key: 'Delete'}))
  check('the endpoints are permanent', h.points.length == n)

  h.tool = 'draw'
  drag(ed, px(0.7), py(0.2), px(0.75), py(0.25))
  check('Draw writes a point where it lands and moves it, one step',
    h.points.length == n + 1 && h.commits.at(-1).desc == 'add point' &&
    h.points.some(p => near(p.t, 0.75) && near(p.v, 0.25)))

  h.tool = 'cut'
  const at = h.points.length
  drag(ed, px(0.125), py(0.9), px(0.125), py(0.9))
  check('Cut writes a point on the curve, the shape unchanged',
    h.points.length == at + 1 && h.points.find(p => near(p.t, 0.125)))

  h.tool = 'point'
  ed.dbl(ev(), px(0.625), py(0.9), 0)
  check('a double-click on nothing writes a point', h.points.length == at + 2)
}


console.log('\na curve with an open end: a clip\'s, as long as it reaches')
{
  const {host: h, ed} = curveHost([{t: 0, v: 0}, {t: 0.25, v: 0.5},
    {t: 0.5, v: 1}])
  h.openEnd = true

  drag(ed, px(0.5), py(1), px(0.75), py(1))
  check('its last point moves in time', near(h.points.at(-1).t, 0.75))

  ed.dbl(ev(), px(0.875), py(0.5), 0)
  check('a point written past it is the new end',
    h.points.length == 4 && near(h.points.at(-1).t, 0.875))

  ed.setPicks(0, new Set([3]))
  ed.key(ev({key: 'Delete'}))
  check('...and the last point can go, the one before it the end again',
    h.points.length == 3 && near(h.points.at(-1).t, 0.75))

  ed.setPicks(0, new Set([0, 1, 2]))
  ed.key(ev({key: 'Delete'}))
  check('...but never down to one point, the first permanent',
    h.points.length == 2 && h.points[0].t == 0 && near(h.points[1].t, 0.75))
}


console.log('\na curve: copies and the clipboard')
{
  const {host: h, ed} = curveHost([{t: 0, v: 0}, {t: 0.25, v: 0.5},
    {t: 1, v: 1}])

  drag(ed, px(0.25), py(0.5), px(0.5), py(0.9), {ctrlKey: true})
  check('Ctrl-drag copies along time, keeping the value',
    h.points.length == 4 && near(h.points[2].t, 0.5) && near(h.points[2].v, 0.5))
  check('...and the copy is what is selected', ed.picks(0).join() == '2')

  ed.key(ev({key: 'c', ctrlKey: true}))
  ed.key(ev({key: 'v', ctrlKey: true}))
  check('a paste lands at the host\'s time, sorted in', h.points.length == 5 &&
    h.points.every((p, k) => !k || h.points[k - 1].t <= p.t))
}


console.log('\na curve: time')
{
  const pts = [{t: 0, v: 0}, {t: 0.25, v: 1}, {t: 0.5, v: 0.5}, {t: 1, v: 0}]

  const d = deleteSpan(pts, 0.25, 0.5, 4)
  check('deleting a span shortens the curve by it', d.len == 3)
  check('...the ends on 0 and 1', d.points[0].t == 0 && d.points.at(-1).t == 1)
  check('...and the two sides meet in a step',
    d.points.some(p => near(p.v, 1)) && d.points.some(p => near(p.v, 0.5)))

  const i = insertSpan(pts, 0.5, 0.75, 4)
  check('inserting one lengthens it, the value held across',
    i.len == 5 && near(i.points[2].v, 0.5) && near(i.points[3].v, 0.5))

  const u = duplicateSpan(pts, 0, 0.5, 4)
  check('duplicating one repeats what was in it',
    u.len == 6 && u.points.filter(p => near(p.v, 1)).length == 2)

  check('a span of all of it cannot be deleted', !deleteSpan(pts, 0, 1, 4))
}


console.log('\nseveral entries, one step')
{
  const h = noteHost([{t: 0, dur: 1, note: 60}])
  const lists = [[{t: 0, dur: 1, note: 60}], [{t: 1, dur: 1, note: 62}]]
  h.items = i => lists[i]
  h.commit = (edits, desc) => h.commits.push({edits, desc})
  const ed = new NoteEdit(h)

  ed.picked = new Map([[0, new Set([0])], [1, new Set([0])]])
  ed.deleteSelected()
  check('a selection across entries goes as ONE edit',
    h.commits.length == 1 && h.commits[0].edits.length == 2)
}


done('itemedit')
