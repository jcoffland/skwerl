import {NoteEdit, endAt} from '../note/noteEdit.js'
import {MINDUR} from '../../../engine/note.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// What an EVENT of a sequence is to the editor base's gestures: a note with no
// pitch (see ui/kinds/note/noteEdit.js, engine/kinds/SeqKind.js).  One row, so
// the cross axis is its VELOCITY -- how tall it is drawn, and what a drag up
// and down sets, as a step's height always was -- and the event is taken
// anywhere in its column, the dim rest above its velocity included.
//
// Placed anywhere, as long as it likes; but on one row an event starting
// inside another CUTS it, and whatever an edit leaves overlapping is cut so on
// the way out (see cut) -- which is what the sequence plays anyway (see
// noteSched.slotsFor).
export class SeqEdit extends NoteEdit {
  static noun  = 'event'
  static nouns = 'events'


  // The event under x, and whether an end of it: the last one wins, as it is
  // drawn on top.  Anywhere up the row.
  hit(i, x, y) {
    const m = this.host.mapOf(i)
    if (y < m.top || m.bottom < y) return null

    const fx     = m.xOf(m.tOf(x))       // x in the first time round
    const events = this.now(i)

    for (let k = events.length - 1; 0 <= k; k--) {
      const n  = events[k]
      const x0 = m.xOf(n.t), x1 = m.xOf(n.t + n.dur)
      if (x0 <= fx && fx <= x1) return {k, edge: endAt(x0, x1, fx)}
    }

    return null
  }


  // In time alone: a band's height is velocity, and selecting by how hard is
  // not what a band is for
  inRegion(n, s) {return !(n.t + n.dur <= s.t0 || s.t1 <= n.t)}


  moved(list, set, dt, dc) {
    return list.map((n, k) => !set.has(k) ? n : {...n,
      t: Math.max(0, n.t + dt), vel: clamp((n.vel ?? 0.8) + dc, 0, 1)})
  }


  pasted(n, t) {return {...n, t: t + n.t}}
  clampC(v) {return clamp(v, 0, 1)}


  // Along by the snap, a bar with Shift; up and down by a twentieth of the
  // velocity, a quarter with Shift
  nudgeBy(e) {
    const h = this.host, s = e.shiftKey
    switch (e.key) {
    case 'ArrowUp':    return [0, s ? 0.25 : 0.05]
    case 'ArrowDown':  return [0, -(s ? 0.25 : 0.05)]
    case 'ArrowRight': return [s ? h.barBeats : h.snap, 0]
    case 'ArrowLeft':  return [-(s ? h.barBeats : h.snap), 0]
    }
    return null
  }


  // One is written as tall as the press is high
  written(m, t, y) {
    return {t, dur: this.host.snap, vel: clamp(m.cOf(y), 0.05, 1)}
  }


  // ...and what is committed has nothing left overlapping
  commitAll(edits, desc) {
    super.commitAll(edits.map(e => ({...e, now: cut(e.now, e.was)})), desc)
  }
}


// On one row an event reaching into the next is cut where the next begins; two
// starting together are one -- the one the edit put there, rather than the one
// that was already there (`was`, the list before it, by identity: what an edit
// does not touch it hands back as it was).  The list keeps its order
// otherwise, so an index that was selected still is unless its event is gone.
export function cut(events, was = []) {
  const old   = new Set(was)
  const order = events.map((n, k) => k)
    .sort((a, b) => events[a].t - events[b].t || a - b)
  const out  = events.map(n => ({...n}))
  const gone = new Set

  for (let j = 0; j < order.length - 1; j++) {
    const ka = order[j], kb = order[j + 1]
    const a  = out[ka], b = out[kb]

    if (b.t - a.t < MINDUR)
      gone.add(old.has(events[ka]) || !old.has(events[kb]) ? ka : kb)
    else if (b.t < a.t + a.dur) a.dur = b.t - a.t
  }

  return gone.size ? out.filter((_, k) => !gone.has(k)) : out
}
