// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One undo history for a document -- the project, or a library entry while it
// is being edited -- undone from wherever you are (see
// docs/Undo_and_Versions.md).
//
// An ENTRY is one gesture: the commands that undo it, what it touched, and the
// editor visit it was made in.  A block is collected into one entry, so no cut
// can split one.  Entries are recorded from the worker's echoes: the graph
// mirror works out each inverse (see CompGraphHistory) and hands it here.
//
// What it touched is a list of TAGS, derived from the commands:
//
//   c5            the whole component: added or deleted
//   c5:data/lanes its config at a path: an edit, a value set
//   c5#           where it sits and how big it is
//   c5@           its wires
//
// A SCOPE is a list of tag prefixes: [''] is everything, ['c3/', 'c3:'] a
// compound's inside, ['c5:'] a panel editor's document.  Undo from a scope
// takes the latest entry touching it; an editor VISIT whose scope lies
// strictly inside is taken as one step.  So the grid undoes a panel session at
// once and the panel undoes its own edits one at a time.
//
// Undo is sent as commands and lands as echoes, so a step is only finished
// once its `end-undo` has come back; the echoes in between record what redoes
// it.  `send(cmd, data)` is the way to the engine.
const BUDGET = 4 << 20    // bytes of entries kept, oldest dropped first


// Whether tag `t` is at or under prefix `p`.  At a boundary: `c5` is not under
// `c50`, nor `lanes/3` under `lanes/30`.
export function within(t, p) {
  if (!p || t == p) return true
  if (!t.startsWith(p)) return false
  return '/:#@'.includes(p[p.length - 1]) || '/:#@'.includes(t[p.length])
}


export const inScope  = (tags, scope) =>
  tags.some(t => scope.some(p => within(t, p)))
export const overlaps = (a, b) =>
  a.some(t => b.some(u => within(t, u) || within(u, t)))

// A visit's scope inside another, and not the same one
const inside = (v, s) =>
  v.every(t => s.some(p => within(t, p))) && v.join() != s.join()


// The path every op of a patch shares, so an edit of one clip is tagged with
// that clip and not with the whole component
export function commonPath(patch) {
  const paths = patch.map(op => op[1])
  const out   = []

  for (let i = 0; paths.length && i < paths[0].length; i++) {
    const k = paths[0][i]
    if (!paths.every(p => i < p.length && p[i] == k)) break
    out.push(k)
  }

  return out
}


// A component's config at a path, as a tag or a scope: `port` is the element
// of a compound the edit names, whose data is its published state
export const dataTag = (id, port, path = []) =>
  `${id}:${[...(port != undefined ? ['state', port] : []), ...path].join('/')}`


export default class History {
  constructor(send) {
    this.send     = send
    this.onChange = null
    this.clear()
  }


  // Not the visits open now: the editors holding them are still open, and a
  // wipe must not hand their ids out again
  clear() {
    const open    = this.open?.map(id => this.visits.get(id)) ?? []
    this.entries  = []
    this.visits   = new Map(open.map(v => [v.id, v]))  // id -> visit
    this.open     = open.map(v => v.id)  // ids of the visits open now, oldest first
    this.nextN    = 1
    this.nextStep ??= 1
    this.depth    = 0            // begin-block nesting of the entry being made
    this.making   = null         // ...and that entry
    this.pending  = []           // steps sent, their echoes not yet home
    this.playing  = null         // the step whose echoes are arriving
    this.holds    = []           // provisional groups open now (see hold)
    this.changed()
  }


  changed() {this.onChange?.()}


  // --- Recording ------------------------------------------------------------
  // `tags` is what the command touched and `desc` what it did
  push(cmd, data, desc, tags) {
    if (this.playing) return this.playing.cmds.push([cmd, data])

    const h = this.holdFor(tags)
    if (h) {
      h.undo.push([cmd, data])
      h.tags.push(...tags)
      h.desc ??= desc
      return
    }

    const e = this.making ?? this.begin(desc)
    e.undo.push([cmd, data])
    e.tags.push(...tags)

    if (!this.depth) this.close()
  }


  begin(desc) {return this.making = this.entry(desc)}


  entry(desc) {
    return {n: this.nextN++, desc, time: Date.now(), tags: [], undo: [],
      redo: null, done: true}
  }


  // The markers the mirror passes on.  A step's own block is part of the step,
  // not an entry.
  marker(cmd, data) {
    switch (cmd) {
    case 'begin-block':
      if (!this.playing && !this.depth++) this.making ??= this.begin(data)
      break

    case 'end-block':
      if (!this.playing && this.depth && !--this.depth) this.close()
      break

    case 'begin-undo': case 'begin-redo':
      this.playing = this.pending.shift() ?? {cmds: []}
      this.playing.cmds = []
      break

    case 'end-undo': case 'end-redo': this.landed(); break
    }
  }


  close(e = this.making) {
    if (e == this.making) this.making = null
    if (!e?.undo.length) return

    e.tags  = [...new Set(e.tags)]
    e.size  = JSON.stringify(e.undo).length
    e.visit = this.visitFor(e.tags)

    // A new edit clears what was undone, as it always has.  In order of when
    // each was begun: a group committed inside a block is newer than the block.
    this.entries = this.entries.filter(x => x.done)
    let i = this.entries.length
    while (i && e.n < this.entries[i - 1].n) i--
    this.entries.splice(i, 0, e)
    this.trim()
    this.prune()
    this.changed()
  }


  trim() {
    let total = this.entries.reduce((sum, e) => sum + e.size, 0)
    while (BUDGET < total && 1 < this.entries.length)
      total -= this.entries.shift().size
  }


  // --- Provisional groups ---------------------------------------------------
  // Real changes a gesture makes on its way to being one step -- a wire pulled
  // off a port, a table taken up to be edited, a wheel turned -- recorded as
  // they land, then committed as ONE entry, or cancelled: played back quietly,
  // leaving nothing on either list.  Joseph's model, from how the wire pull
  // always worked.  An audition is not one of these: it reaches the worker
  // and records nothing, and its commit carries where it started (see Patch).
  //
  // A group takes only what lands in its scope, so a knob moved by MIDI in the
  // middle of a drag is a step of its own.  `soft`: nothing the user did yet
  // -- a table taken up to be edited -- so an undo that comes first cancels it
  // rather than making it a step (see settle).
  hold(scope, desc, soft = false) {
    const h = {id: this.nextStep++, scope, desc, soft, undo: [], tags: []}
    this.holds.push(h)
    return h.id
  }


  // The newest group taking these tags
  holdFor(tags) {
    for (let i = this.holds.length - 1; 0 <= i; i--)
      if (inScope(tags, this.holds[i].scope)) return this.holds[i]
  }


  // `desc` names the step where the gesture only knows at the end what it was:
  // a wire pulled off is a move or a disconnect by where it is dropped
  release(id, commit, desc) {
    const h = this.holds.find(h => h.id == id)
    if (!h) return
    this.holds = this.holds.filter(x => x != h)

    if (commit)
      return this.close({...this.entry(desc ?? h.desc), tags: h.tags, undo: h.undo})

    // What it did to a component since deleted went with the component
    const undo = h.undo.filter(([cmd, data]) => this.alive?.(cmd, data) ?? true)
    if (!undo.length) return

    this.send('begin-transient')
    for (const [cmd, data] of undo.reverse()) this.send(cmd, data)
    this.send('end-transient')
  }


  // --- Visits ---------------------------------------------------------------
  // An editor opened on `scope`.  Its parent is the innermost visit open now
  // that holds it, which is how a clip editor's visit sits inside its Lanes
  // panel's and a panel's inside a compound's.
  //
  // One already open on the same scope is the same visit: a panel and the
  // editor in it, or the Lanes editor coming back after a clip.  Counted, so
  // it lasts as long as the last of them.
  enter(scope, label) {
    const same = this.open.map(id => this.visits.get(id))
      .find(v => v.scope.join() == scope.join())
    if (same) return ++same.refs && same.id

    const id     = this.nextStep++
    const parent = [...this.open].reverse()
      .find(v => inside(scope, this.visits.get(v).scope))

    this.visits.set(id, {id, scope, label, parent, open: true, refs: 1})
    this.open.push(id)

    return id
  }


  leave(id) {
    const v = this.visits.get(id)
    if (v && 0 < --v.refs) return

    if (v) v.open = false
    this.open = this.open.filter(x => x != id)
    this.prune()
  }


  // A closed visit nothing is in any more -- nothing was done in it, or all of
  // it was undone and then cleared -- is one nothing will ever name
  prune() {
    for (const v of [...this.visits.values()])
      if (!v.open && !this.entries.some(e => this.under(e.visit, v.id)))
        this.visits.delete(v.id)
  }


  // The innermost open visit an entry's tags reach
  visitFor(tags) {
    for (let i = this.open.length - 1; 0 <= i; i--) {
      const id = this.open[i]
      if (inScope(tags, this.visits.get(id).scope)) return id
    }
  }


  // Whether visit `v` is `id` or inside it
  under(v, id) {
    for (; v; v = this.visits.get(v)?.parent) if (v == id) return true
    return false
  }


  // Whether a visit holds anything not yet undone (a compound's Discard asks)
  dirty(id) {return this.entries.some(e => e.done && this.under(e.visit, id))}


  // --- What a step would take -----------------------------------------------
  // The latest entry touching `scope`, and the visit it is a step of there: the
  // outermost one lying strictly inside the scope, or none
  pick(scope, done) {
    let best = null

    for (const e of this.entries)
      if (e.done == done && inScope(e.tags, scope) &&
        (!best || (done ? best.n < e.n : best.undone < e.undone))) best = e

    if (!best) return []
    if (!done) return this.entries.filter(e => e.step == best.step)

    let group = null
    for (let v = this.visits.get(best.visit); v; v = this.visits.get(v.parent))
      if (inside(v.scope, scope)) group = v.id

    return group
      ? this.entries.filter(e => e.done && this.under(e.visit, group)) : [best]
  }


  canUndo(scope) {return !!this.pick(scope, true).length}
  canRedo(scope) {return !!this.pick(scope, false).length}


  // What the step is called: the entry, or the visit holding all of it -- the
  // first entry may be in a visit nested inside that one
  descOf(list) {
    if (list.length < 2) return list[0]?.desc ?? ''

    let v = this.visits.get(list[0].visit)
    while (v && !list.every(e => this.under(e.visit, v.id)))
      v = this.visits.get(v.parent)

    return v ? `${v.label} (${list.length} changes)` : `${list.length} changes`
  }


  undoDesc(scope) {return this.descOf(this.pick(scope, true))}
  redoDesc(scope) {return this.descOf(this.pick(scope, false))}


  // Everything else a step drags with it.  Undoing an entry out of order is
  // only sound where nothing later that is still done touched the same thing
  // -- its inverse was taken before that change and would put back what that
  // change replaced.  Redo the same, the other way.
  conflicts(list, undo) {
    const out = new Set(list)

    for (let grew = true; grew;) {
      grew = false

      for (const e of this.entries)
        if (!out.has(e) && e.done == undo && [...out].some(x =>
          (undo ? x.n < e.n : e.n < x.n) && overlaps(e.tags, x.tags))) {
          out.add(e)
          grew = true
        }
    }

    return [...out].filter(e => !list.includes(e))
  }


  // --- Stepping -------------------------------------------------------------
  // `ask(n, list, undo)` is asked when a step drags other changes with it --
  // later ones for an undo, earlier ones for a redo -- and answers whether to
  // take them too.  Resolves once the step has landed.
  async undo(scope, ask) {
    this.settle(scope)
    return this.step(this.pick(scope, true), true, ask)
  }


  async redo(scope, ask) {
    this.settle(scope)
    return this.step(this.pick(scope, false), false, ask)
  }


  // A group open where a step is about to be taken must not be under it, and
  // is settled BEFORE the step is picked: a gesture's is what was done and
  // becomes the step to undo, a soft one is abandoned and goes back.  One
  // elsewhere -- a table taken up in another panel -- is not in the way.
  settle(scope = ['']) {
    for (const h of this.holds.filter(h => overlaps(h.scope, scope)))
      this.release(h.id, !h.soft)
  }


  async step(list, undo, ask) {
    if (!list.length) return false

    const more = this.conflicts(list, undo)
    if (more.length && !await ask?.(more.length, more, undo)) return false

    return this.play([...list, ...more], undo)
  }


  // Undo every entry after `n`, or redo every one up to it: the browser's
  // "back to here".  Over the whole timeline that is in order from the end,
  // so nothing conflicts.  Narrowed to a `scope` -- the browser showing one
  // editor's -- it is that editor's entries only, and one elsewhere that
  // touched the same thing is asked about as an editor's own Ctrl-Z asks.
  goTo(n, scope, ask) {
    this.settle(scope)
    const i = this.entries.findIndex(e => e.n == n)
    const e = this.entries[i]
    if (!e) return Promise.resolve(false)

    return e.done ? this.step(this.after(i + 1, scope), true, ask)
      : this.step(this.entries.slice(0, i + 1)
        .filter(x => !x.done && (!scope || inScope(x.tags, scope))), false, ask)
  }


  // ...and back to BEFORE entry `n`: it and everything after it undone.  The
  // browser's way to the start, which has no entry before it to go to.
  back(n, scope, ask) {
    this.settle(scope)
    const i = this.entries.findIndex(e => e.n == n)
    return this.step(i < 0 ? [] : this.after(i, scope), true, ask)
  }


  // The done entries from index `i` on, in `scope` where there is one
  after(i, scope) {
    return this.entries.slice(i)
      .filter(x => x.done && (!scope || inScope(x.tags, scope)))
  }


  // A visit's changes, all of them: a compound's Discard
  undoVisit(id) {
    this.settle(this.visits.get(id)?.scope)
    const list = this.entries.filter(e => e.done && this.under(e.visit, id))
    return this.play([...list, ...this.conflicts(list, true)], true)
  }


  // Sent in one go: newest first for an undo, oldest first for a redo, each
  // bracketed so its echoes can be told from the next one's
  //
  // One step at a time: an entry is undone once its echoes are home, and a
  // second Ctrl-Z before then would pick the same one and apply it twice
  play(list, undo) {
    if (!list.length || this.pending.length || this.playing)
      return Promise.resolve(false)

    list.sort((a, b) => undo ? b.n - a.n : a.n - b.n)
    const step = this.nextStep++
    const [begin, end] = undo ? ['begin-undo', 'end-undo']
      : ['begin-redo', 'end-redo']

    return new Promise(resolve => {
      list.forEach((e, i) => {
        const last = i == list.length - 1
        this.pending.push({e, undo, step, done: last && resolve})

        this.send(begin)
        this.send('begin-block', e.desc)
        for (const [cmd, data] of [...(undo ? e.undo : e.redo)].reverse())
          this.send(cmd, data)
        this.send('end-block')
        this.send(end)
      })
    })
  }


  // One entry's echoes are home: what came back is what reverses the step
  landed() {
    const p = this.playing
    this.playing = null
    if (!p?.e) return

    const {e, undo} = p
    e.size = JSON.stringify([p.cmds, undo ? e.undo : e.redo]).length

    if (undo) {
      e.redo   = p.cmds
      e.done   = false
      e.step   = p.step
      e.undone = this.nextStep++
    } else {
      e.undo = p.cmds
      e.done = true
      delete e.step
      delete e.undone
    }

    this.changed()
    if (p.done) p.done(true)
  }


  // --- The session --------------------------------------------------------
  // Everything but what is in flight.  A visit open now is a closed one after a
  // reload: whatever reopens is a visit of its own.
  toJSON() {
    return {entries: this.entries, nextN: this.nextN, nextStep: this.nextStep,
      visits: [...this.visits.values()].map(v => ({...v, open: false}))}
  }


  load(json) {
    this.clear()
    if (!Array.isArray(json?.entries)) return

    this.entries  = json.entries
    this.nextN    = json.nextN
    this.nextStep = Math.max(json.nextStep, this.nextStep)
    for (const v of json.visits ?? []) this.visits.set(v.id, v)
    this.changed()
  }
}
