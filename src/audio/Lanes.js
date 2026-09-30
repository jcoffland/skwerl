import {sortClips, clipAt, clipEnd, endValues, phaseOf, REST, clampClip,
  lanesEnd, spanOf as clipSpan, barsOf as clipBars} from '../engine/clips.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'
import {stripSpan, growSize} from '../engine/grow.js'
import {cellH}     from '../engine/layout.js'
import {PORT_TOP, PORT_PITCH, PORT_EDGE} from '../engine/portConfig.js'
import SampleWindow from '../algo/SampleWindow.js'
import {sourceFor} from '../engine/SampleSource.js'
import {spbOf, sampOf, playLen} from '../engine/sampDoc.js'
import {kindOf, SampleClip} from '../engine/clipKinds.js'
import {newHold, newStep} from '../algo/noteSched.js'
import {ACTIVE} from '../engine/VoicePool.js'
import Random    from '../algo/Random.js'
import Patch     from '../engine/Patch.js'
import {laneOff} from '../engine/laneGroups.js'

// Lanes: a stack of tracks, each a stretch of the arrangement with CLIPS on it
// and three outputs of its own (see docs/Lanes.md).  It replaces Automation,
// which was the same thing for curves alone.
//
// A lane holds any kind of clip and may hold more than one kind at once -- a
// curve, a beat sequence, a note pattern or a sample, side by side on the same
// row.  What a clip IS, where it sits and how its region repeats is
// engine/clips.js for every one of them; what it HOLDS and what it is worth is
// engine/clipKinds.js.  Nothing here switches on a kind.
//
//   audio<slot>   what the sample clips on the lane play
//   note<slot>    what the beat-seq and note clips on it play
//   auto<slot>    what the curve clips on it put out
//
// Three always, never ports that come and go as clips are added: a wire whose
// survival depended on what was on the lane at the time is the one thing a
// patch cannot tolerate.  A port with nothing feeding it is quiet, and quiet is
// cheap -- the loop below skips a lane with no clips of that kind entirely.
//
// P1 fills `auto` only.  `audio` and `note` exist, are wired like anything
// else, and are silent until P3 and P4.
//
// --- slots -------------------------------------------------------------
//
// A lane has two numbers and they are not the same.  Its SLOT is its identity:
// its ports are named from it and keep those names for life, and `data.lanes`
// is indexed by it.  Its ROW is where it is drawn, and `data.order` is the only
// place that lives.  So reordering lanes permutes one array and touches nothing
// else -- no port renamed, no connection moved, no buffer rebuilt.
//
// A deleted lane leaves a hole, which is `null` in `data.lanes`: it costs no
// port and no buffer, and the next lane added takes the lowest slot not in use.
// That is the free list, and it is derived rather than kept -- a stored one can
// disagree with the lanes themselves after an undo, and then the component
// hands out a slot that is already wired.

// ...and so 192 ports, which is the real ceiling.  Exported because the editor
// asks the same question and a second 64 written there is one to keep in step.
export const MAX_LANES = 256
const LANES = MAX_LANES

// What the fetch was asked for, as a comparable value -- the file and what has
// been done to it, which is the identity MediaResolve keys its own cache by
// (see `wanted` there).  Two clips on the same sample ask for the same audio;
// changing either the file or an edit asks for something else.
const mediaKey = c =>
  `${c.src}#${JSON.stringify(c.edits ?? [])}#${JSON.stringify(c.params ?? {})}`


// A clip that plays: one with a length, and not switched off
const playing = c => c && 0 < c.len && !c.disabled


// A voice with nothing on it this sample.  Every lane of a note port has to be
// written every sample: a buffer is reused block to block, so a lane left alone
// holds whatever it last held (see engine/note.js).
const rest = (out, v, s) => {
  for (let l = 0; l < out[v].length; l++) out[v][l][s] = 0
}

// Face geometry, in cells.  A lane is half a cell tall, so two share a row and
// a stack of them is half the footprint it would otherwise be -- and the lanes
// share out whatever the round up to whole cells leaves, with the strip at the
// foot that holds the `play` select, so there is no empty half row (see
// grow.stripSpan).
const LANE  = 0.5       // a lane's own row
const FOOT  = 0.25      // the strip under the lanes, for the `play` select
const PAD   = 0.03      // ...and how far a lane's plot is in from its ends
const TEXT  = 0.22      // the name, one line of it
const INSET = 0.04      // ...and how far in from the plot's corner it sits

const GROW = {port: 'auto', side: 'output', y: LANE, base: FOOT, fill: true,
  noun: 'lane'}

const row = n => stripSpan(GROW, n)
const top = (i, n) => i * row(n)

// The three outputs, down the right-hand edge of the lane, in the order a
// signal chain reads them.  In px like every other port, from the top of the
// lane at the usual pitch -- so the lane is converted, at the height the count
// grows the box to.
const OUTS = [
  {port: 'audio#', type: 'audio'},
  {port: 'note#',  type: 'note'},
  {port: 'auto#',  type: 'signal'},
]

const topPx = (i, n) => top(i, n) * cellH(growSize({grow: GROW}, n).height)
const outT  = k => (i, n) => topPx(i, n) + PORT_TOP + k * PORT_PITCH


// How one lane is drawn.  `#` is the lane's SLOT and every place on it is a
// function of the row and the count -- which is what makes these one element
// per lane rather than several (see engine/faces.js, stripEl, whose row and
// key are two arguments for exactly this reason).
const LANE_UI = [
  // What starts it and what it plays against, as on a Piano Roll: on the left
  // of the first lane, and the mode in the strip along the foot
  {input: 'phase', ui: 'port', units: 'px', l: PORT_EDGE, t: PORT_TOP},
  {input: 'gate',  ui: 'port', units: 'px', l: PORT_EDGE,
    t: PORT_TOP + PORT_PITCH},
  {input: 'play',  ui: 'select', units: 'px', l: 0, w: 90, h: 20, b: 0},

  ...OUTS.map((o, k) => ({
    ui: 'port', output: o.port, units: 'px', r: PORT_EDGE, t: outT(k),
  })),

  {
    // `song` draws it against the Lanes' own head, in bars, rather than a
    // head per voice (see ui/Curve.playheads).
    // Addressed as one CLIP -- the lane's list and an index into it -- so what
    // this element holds is a bag of points exactly as a Curve's is, and every
    // mechanism that reads or writes an element's bag goes on working without
    // knowing a lane holds several (see ui/mediaHolder.js, uiElement.elPath).
    //
    // The whole width of the face: the name is laid OVER it rather than taking
    // a column of its own beside it, since an arrangement is what the width is
    // for (Joseph, 2026-09-23).
    //
    // Its lane is found by SLOT (`s`), which is what `data.lanes` is indexed by;
    // `i` is the row, which is only where it is drawn (see faces.stripEl).
    state: 'curve', ui: 'curve', data: (i, n, s) => ['lanes', s, 'clips'],
    index: 0,
    // No drops on the face: clips are placed in the panel (Joseph,
    // 2026-09-27; see LanesEditor.onMedia).  Empty rather than absent, since
    // absent falls back to what a `curve` element takes (see
    // components/mediaTarget.entryTakes).
    song: true, media: [],
    // The whole row, no gap to the next: the lanes are told apart by the strip
    // along the top of each, in its color (see ui/Curve.renderClips)
    l: PAD, t: top, r: PAD, h: (i, n) => row(n),
  },

  {
    // Read-only: a lane is NAMED in the editor, which is where its name sits
    // beside the lane it belongs to.  The face only says which lane is which,
    // and says it the same way whether the name was typed or borrowed from what
    // the lane drives (see ui/TextCtrl.vue, portDests.stripLabel).
    //
    // In the top left corner of the plot, drawn OVER it -- so AFTER it in this
    // list, which is the order a face stacks its elements in.  It takes no
    // pointer (see TextCtrl's `text-read`), so a drop or a click on the corner
    // of a lane still lands on the lane.
    //
    // `index` is the SLOT, which is how the name borrowed from what the lane
    // is wired to is asked for.  Without it every unnamed lane asked about
    // strip 0 and was called after the first lane's destination.
    state: 'label', ui: 'text', data: (i, n, s) => ['lanes', s, 'name'],
    index: (i, n, s) => s, readonly: true,
    overlay: true, placeholder: i => `${i + 1}`,
    // Greyed while it is off, or its group is
    dim: (i, n, s) => [['lanes', s, 'disabled'],
      ['groups', ['lanes', s, 'group'], 'disabled']],
    l: PAD + INSET, t: (i, n) => top(i, n) + 2 * PAD + INSET / 2, r: 0.25,
    h: TEXT,
  },
]


// A lane as it is born: no name, no clips, and no `voices` until something on
// it needs one (see P3 -- a lane with no note clips is mono, and mono is what
// an absent setting means).
const newLane = () => ({name: '', clips: []})


// The slots in ROW order, which is what names this component's ports and how
// many rows its face has.  Both questions, one answer (see strips.stripKeys).
const orderOf = data => {
  const order = Array.isArray(data?.order) ? data.order : []
  const lanes = Array.isArray(data?.lanes) ? data.lanes : []

  // Only slots that are really there.  A file naming a slot it does not hold
  // would otherwise build ports for a lane that cannot be drawn.
  return order.filter(s => Number.isInteger(s) && lanes[s])
}


// The lowest slot not in use -- the free list, derived
const freeSlot = lanes => {
  for (let s = 0; s < LANES; s++) if (!lanes[s]) return s
  return -1
}


export default class Lanes {
  constructor(ctx) {
    this.lanes = []       // [{slot, clips, ends}] -- only lanes with curve clips
    this.notes = []       // [{slot, clips, hold}]  -- ...and with note clips
    this.audio = []       // [{slot, clips}]        -- ...and with sample clips
    this.slots = []       // every lane's, for the ports that must be cleared
    this.quiet = []       // ...and the curve and note ports nothing plays

    // The audio the fetch has handed over, by what was asked for (see
    // `mediaKey`).  It arrives as an edit ON THE CLIP, which is the right place
    // for it right up until something rewrites the clip list -- and moving or
    // resizing a clip does exactly that, from a UI copy that has never held a
    // sample in its life.  So an ordinary drag threw the audio away, and
    // nothing fetched it again: the main thread still held that it had been
    // delivered.  A sample clip played once and then never again (Joseph,
    // 2026-09-20).
    //
    // Which makes this component the one that HOLDS its audio, keyed by what
    // the clip asks for rather than by where the clip sits.
    this.got = new Map()
    this.nVoices = ctx?.nVoices || 1
    // How long a bar is, in beats.  A note pattern is laid out in beats and a
    // clip is placed in bars, so this is what turns one into the other -- and
    // it is the SIGNATURE's, not four: a clip's placement already reads
    // `ctx.barBeats`, and hardcoding it here made the two disagree in every
    // song that is not in 4/4 (Joseph, 2026-09-20).
    this.barBeats = ctx?.barBeats || 4
    this.rand    = new Random(ctx?.nextSeed?.() ?? 1)
    // What the document's seconds are worth.  An edit arrives without a ctx and
    // a source is built there, so this is kept (see sourceFor).
    this.rate    = ctx?.rate || 48000

    // Where the whole stack is playing, one head for every lane: in bars per
    // sample, and whether it is playing at all there (see `where`)
    this.head      = new PlayHead()
    this.len       = 0              // beats: the end of the last clip
    this.clock     = 0              // beats, from a wired phase input
    this.phasePrev = 0
    this.x         = new Float64Array(_BLOCK_)
    this.on        = new Uint8Array(_BLOCK_)
    this.pass      = new Float64Array(_BLOCK_)
  }


  // In row order, so the row is the position and the entry is the slot whose
  // ports that row carries
  static stripKeys(config) {return orderOf(config?.data)}


  // The `data` ops for a splice of the ROWS: `remove` rows at `at` replaced by
  // `insert` new lanes -- blank, or what `fill` holds -- or, where `at` is a
  // LIST of rows, those rows deleted, wherever they are.  This is what the
  // resize grip and the editor's own add and delete both go through, so there
  // is one statement of what adding and removing a lane does (see
  // engine/strips.js, stripData).  A group a delete leaves with no lanes goes
  // with them.
  //
  // Two arrays move, and they say different things.  `order` is spliced, since
  // that IS the row order.  `lanes` is indexed by slot, so a new lane is
  // written at the lowest free one and a deleted lane's entry becomes a hole --
  // `null`, which costs no port and no buffer and is what the next add fills.
  // Written per slot, the ones that changed: the lanes are the whole of what
  // this component holds, and a lane added is not every lane again.  Undone to
  // both as they were, which the history keeps as what differs (see
  // Patch.lean).
  static stripData(config, at, remove = 0, insert = 0, fill) {
    const data  = config.data ?? {}
    const order = orderOf(data)
    const lanes = Array.isArray(data.lanes) ? [...data.lanes] : []
    const rows  = Array.isArray(at) ? at : null

    if (rows) [at, remove, insert] = [Math.min(...rows), rows.length, 0]

    remove = Math.max(0, Math.min(remove, order.length - 1))
    insert = Math.max(0, Math.min(insert, LANES - order.length + remove))
    if (!remove && !insert) return null
    if (rows && remove < rows.length) return null     // the last lane stays

    const next = rows ? order.filter((_, r) => !rows.includes(r)) : [...order]
    const gone = rows ? order.filter((_, r) => rows.includes(r))
      : next.splice(at, remove)

    for (const slot of gone) lanes[slot] = null

    const born = []
    for (let i = 0; i < insert; i++) {
      const slot = freeSlot(lanes)
      if (slot < 0) break

      lanes[slot] = fill?.[i] ?? newLane()
      born.push(slot)
    }

    next.splice(at, 0, ...born)

    // Trailing holes are not kept: an hour's editing would otherwise leave a
    // tail of nulls in the file for lanes nobody remembers
    while (lanes.length && !lanes[lanes.length - 1]) lanes.pop()

    const empty = Object.keys(data.groups ?? {})
      .filter(g => !next.some(s => lanes[s]?.group == g))

    return {
      // No `shift`: a lane is named by its slot, so nothing a lane carries
      // moves when another comes or goes (see strips.stripEdit)
      n: next.length, at, remove: gone.length, insert: born.length,
      patch: [['set', ['data', 'order'], next],
        ...Patch.diff(['data', 'lanes'], data.lanes, lanes),
        ...empty.map(g => ['del', ['data', 'groups', g]])],
      inverse: [['set', ['data', 'order'], copy(data.order)],
        ['set', ['data', 'lanes'], copy(data.lanes)],
        ...empty.map(g => ['set', ['data', 'groups', g], copy(data.groups[g])])],
    }
  }


  // The bags inside this component's data that hold MEDIA, as {at, data}.
  //
  // A sample clip names a file rather than carrying one -- a `.skwerl` is a
  // document, and inlining takes is what Long_Clips.md already refused to do --
  // so the audio is fetched and handed over exactly as a Sampler's is.  What is
  // different is only how deep the bag sits: a lane, then a clip, where every
  // other holder is a component or one of its face elements and neither walk
  // reaches this (see engine/MediaResolve.js).
  static mediaBags(config) {
    const data = config?.data ?? {}
    const out  = []

    for (const slot of orderOf(data))
      (data.lanes[slot].clips ?? []).forEach((c, i) => {
        if (c && kindOf(c).out == 'audio' && c.src)
          out.push({at: ['data', 'lanes', slot, 'clips', i], data: c})
      })

    return out
  }


  // A clip whose stored content length disagrees with the audio that turned up
  // for it, as the ops that put it right.
  //
  // `bags` is what `mediaBags` named, with the frame count of what was actually
  // fetched for each (see engine/MediaResolve.settleBags).
  //
  // ONE thing is settled and it happens ONCE: a document that has never had a
  // loop gets one, covering the file at the tempo it arrived at.  A loop length
  // has to start somewhere and that is the only sensible somewhere; from then
  // on it is the document's, and moving it is what changes how often the lane
  // repeats (see clipKinds.SampleClip.contentBars).
  //
  // Nothing else is derived here.  This used to re-measure the clip's content
  // length against the audio and the tempo on every settle, which made a clip's
  // size on the lane a function of the tempo and needed a repair pass to hold
  // it -- a pass that got it wrong in both directions over two days (Joseph,
  // 2026-09-22 and 23).  The clip stores no content length at all now, so there
  // is nothing to repair.
  static settleBags(config, bags, ctx) {
    const out = []
    const spb = spbOf(ctx.bpm, ctx.beats)

    for (const {at, data: c, frames} of bags) {
      if (!frames || !c || c.play) continue

      const doc = sampOf(c, {secs: frames / (ctx.rate || 48000),
        rate: ctx.rate, spb})

      if (0 < playLen(doc)) out.push(['set', [...at, 'play'], doc.play])
    }

    return out
  }



  // The outputs that root a VOICE DOMAIN of their own, and how wide.
  //
  // A lane with note clips on it is a domain: two lanes playing notes cannot
  // steal each other's voices, and a part is as polyphonic as its own setting
  // says rather than as whatever else is in the patch (see docs/Lanes.md).
  //
  // A lane with NO note clips roots nothing at all -- it is mono, its `note`
  // port is a mono port, and it costs no pool, no voice slots and no buffers.
  // The pool appears when the first note clip lands and goes when the last one
  // leaves, which is an ordinary re-analysis on a shape change.
  //
  // `voices` absent means the context's default, which is what a lane that has
  // never been asked about polyphony should be.
  static polyPorts(config) {
    const data = config?.data ?? {}
    const out  = []

    for (const slot of orderOf(data)) {
      const lane = data.lanes[slot]

      if (lane.clips?.some(c => kindOf(c).out == 'note'))
        out.push({port: `note${slot}`, voices: lane.voices})
    }

    return out
  }


  // Whether the face's resize grip may take this down to `n` rows.  It may
  // always ADD; taking one away is only allowed where the lane going is empty
  // and nothing is wired to it, because the grip is a size control and not a
  // delete -- losing a lane's clips to a drag on the corner of a box is not
  // something anyone asked for (see docs/Lanes.md).
  //
  // `held` is the ports something REFERS to, which is the same three-way hold
  // strips.js already uses: a wire, a compound's face, or data (see heldPorts).
  // Deleting a lane ON PURPOSE goes through the editor's own grip and is not
  // asked -- that one is a delete and says so.
  static canShrink(config, n, held) {
    const order = orderOf(config?.data)
    const lanes = config?.data?.lanes ?? []

    for (let row = n; row < order.length; row++) {
      const slot = order[row]

      if (lanes[slot]?.clips?.length) return false
      if (OUTS.some(o => held?.has(o.port.replace('#', slot)))) return false
    }

    return true
  }


  static get config() {
    return {
      voiceless: true,      // one lane value, the same for every voice

      // Explicit: three ports a lane means there is no one spare to reach for,
      // so a lane is ADDED by asking rather than revealed by wiring (see
      // grow.js, and the `+` in the editor).  The count is the length of the
      // order, not a field of its own -- a second field saying how many rows
      // there are is a copy of what the list already knows.
      grow: {count: 'order', explicit: true, max: LANES},

      // Persistent, edited via the `edit` command.  `lanes` is BY SLOT and may
      // hold nulls; `order` is row -> slot and is the only place the drawn
      // order lives.  `snap` and `laneH` are editor prefs that ride along so
      // they survive close and reload, as a Curve's do.
      data: {
        lanes: [{name: '', clips: []}],
        order: [0],
        snap: true, laneH: 60,
      },

      // Played as a Piano Roll plays its pattern, over the Lanes' own length --
      // the end of its last clip (see algo/PlayHead.js, clips.lanesEnd).
      // Ungated, a loop runs off the song's beat, so one as long as the song
      // plays it straight through and a shorter one repeats.
      inputs: {
        phase: {type: 'signal'},
        gate:  {type: 'signal', note: 'gate'},       // rising edge = play from the top
        play:  playInput('loop'),
      },

      outputs: Object.fromEntries(OUTS.map(o => [o.port, {type: o.type}])),

      // What a lane's elements are called.  One name for every lane, not one
      // per lane: they are the same thing repeated, and which lane an element
      // shows is its `data` path's business (see uiElement.elPath).
      state: {label: {}, curve: {}},

      face: {
        name:   'Lanes',
        cat:    'envelope',
        width:  3,
        height: 1,          // one lane, a whole row; `grow` keeps this in step
        grow:   GROW,

        // Lanes run the length of an arrangement, so the width is worth having;
        // the height is the lane count's, and the grip leaves a grown axis
        // alone (see ResizeGridAction).
        resize: {minX: 1, minY: 1, maxX: 24, maxY: Math.ceil(LANES * LANE)},

        ui: LANE_UI,
      },
    }
  }


  // Rebuild the working lanes whenever config.data changes.  Only lanes with
  // curve clips are built at all: one with none has nothing to say on `auto`
  // and running it would be a search per block for an answer that is always the
  // rest value.
  //
  // Sorted here rather than trusted, since a file can hold them in any order,
  // and held to a viable range for the same reason (see clips.clampClip).
  update(config, ctx) {
    // The signature can change under a loaded pattern, and the layout above is
    // a function of it
    if (ctx.barBeats && ctx.barBeats != this.barBeats) {
      this.barBeats = ctx.barBeats
      this.onEdit(config)
    }

    // Where the head is, in bars, for the face and the editor to draw -- or -1
    // where nothing is playing
    const at = this.on[_BLOCK_ - 1] ? this.x[_BLOCK_ - 1] : -1
    ctx.update(config.state.curve._index, at)
  }


  // A clip with its audio on it: what this edit carried, where it carried any,
  // and otherwise what was handed over for the same file last time.  Asking
  // again is not an option down here -- fetching is the main thread's, and it
  // believes this component already has it.
  heldAudio(c) {
    if (!c.src) return c

    const key = mediaKey(c)
    if (c._window?.length) {
      this.got.set(key, {win: c._window, frozen: c._frozen ?? null})
      return c
    }

    const had = this.got.get(key)
    return had ? {...c, _window: had.win, _frozen: had.frozen} : c
  }


  onEdit(config) {
    const data = config.data ?? {}
    const want = new Set()           // the audio still asked for anywhere

    // What each note lane's voices were holding, carried across the rebuild.
    // Built fresh, a note mid-way through read as a new one the next sample --
    // so every edit anywhere in the stack, every frame of a drag, retriggered
    // every note sounding on every lane: a buzz at the rate the pointer moved
    // (Joseph, 2026-09-24).  `emit` knows the held note by its onset, which is
    // what lets it survive the notes being laid out again (see noteSched.emit).
    const held = new Map(this.notes.map(l => [l.slot, l]))

    this.lanes = []
    this.notes = []
    this.audio = []
    this.slots = orderOf(data)
    this.len   = lanesEnd(this.slots.map(s => data.lanes[s])) * this.barBeats

    for (const slot of this.slots) {
      const lane  = data.lanes[slot]
      // A clip switched off is not there: the lane plays past it as it plays
      // any gap (see `playing`)
      const clips = sortClips((lane.clips ?? [])
        .filter(c => playing(c) && kindOf(c).out == 'auto')
        .map(clampClip))

      // A lane switched OFF plays nothing and every port of it is zero -- by
      // itself or by its group.  Its audio is still asked for, so switching it
      // back on is instant.
      const on = !laneOff(data, lane)

      if (on && clips.length)
        this.lanes.push({slot, clips, ends: endValues(clips)})

      // ...and the NOTE clips, scheduled onto voices the same way a Piano Roll
      // schedules a pattern -- the same code, against this lane's own pool (see
      // algo/noteSched.js, and VoiceDomains for where the pool comes from).
      //
      // Per CLIP, because each has its own notes; the voice assignment is what
      // decides how a chord is spread, and two clips on one lane are two
      // patterns rather than one long one.
      const nv  = Math.max(1, Math.round(lane.voices ?? this.nVoices))
      const own = sortClips((lane.clips ?? [])
        .filter(c => playing(c) && kindOf(c).out == 'note')
        .map(clampClip))

      // The SAMPLE clips, which play a file the main thread decoded and handed
      // over.  One with nothing in it yet is kept out: the fetch lands as an
      // edit, and until it does there is nothing to read (see mediaBags).
      //
      // `heldAudio` before the filter, not after: the clip this edit carries
      // may be a UI copy with no samples on it at all, and what it plays is
      // then what was handed over for the same file before (see `got`).
      const wav = sortClips((lane.clips ?? [])
        .filter(c => c && 0 < c.len && kindOf(c).out == 'audio')
        .map(c => this.heldAudio(clampClip(c)))
        .filter(c => {
          if (c.src) want.add(mediaKey(c))
          return c._window?.length && !c.disabled
        }))

      // Each in a SampleWindow, which is what a Sampler plays out of -- so a
      // clip is READ by exactly the code a Sampler reads by, cubic Lagrange and
      // all, rather than by a second interpolator written here (see
      // algo/SampleWindow.js, audio/Sampler.js).
      //
      // Built per clip and per edit, which costs nothing: a window WRAPS the
      // memory it was handed rather than copying it, so two clips on one file
      // share the audio and an edit to a clip's gain rebuilds a header (see
      // algo/SampleWindow.of).
      //
      // ...and read through the clip's own DOCUMENT, which says which stretches
      // of that file to play and what is done to each.  A clip that says
      // nothing a window does not reads the window itself (see
      // engine/SampleSource.js).
      if (on && wav.length) this.audio.push({slot, clips: wav.map(c =>
        ({clip: c,
          src: sourceFor(c, new SampleWindow(c._window), this.rate,
            c._frozen)}))})

      if (!on || !own.length) continue

      const was = held.get(slot)

      // Whatever each kind wants worked out once per edit.  What that IS is
      // the kind's business -- a note pattern lays its notes onto voices, a
      // step pattern has nothing to lay out -- so there is no switch here (see
      // clipKinds.ClipKind.prepare).
      this.notes.push({
        slot, nv,
        clips: own.map(c => ({clip: c, kind: kindOf(c),
          prep: kindOf(c).prepare(c, nv, this.barBeats)})),
        // The state a kind carries between samples.  Both are held per LANE
        // rather than per clip: a glide and a step onset run across a clip
        // boundary exactly as they run across a repeat.
        hold: was?.hold.length == nv ? was.hold
          : Array.from({length: nv}, newHold),
        step: was?.step ?? newStep(),
      })
    }

    const auto = new Set(this.lanes.map(l => `auto${l.slot}`))
    const note = new Set(this.notes.map(l => `note${l.slot}`))
    this.quiet = this.slots.flatMap(s => [`auto${s}`, `note${s}`])
      .filter(port => !auto.has(port) && !note.has(port))

    // Audio nothing asks for any more: a clip deleted, or pointed somewhere
    // else.  Megabytes apiece, so it is not kept on the chance it comes back --
    // the main thread fetches again if it does (see MediaResolve, which prunes
    // its own cache on the same rule).
    for (const key of this.got.keys())
      if (!want.has(key)) this.got.delete(key)
  }


  // Where the head is each sample of this block, in bars, as a Piano Roll's is
  // (see PianoRoll.process): a wired phase is the clock, else the song's beat;
  // a gate starts it, and ungated the looping modes run from the song's beat 0
  // while trigger and one-shot wait for one.  `pass` is how many times round
  // the Lanes it has been, which a note lane needs to tell a loop coming round
  // from standing still (see playNotes).
  where(inputs, ctx) {
    const {phase, gate, play} = inputs
    const head = this.head, len = this.len, bar = ctx.barBeats
    let clock  = this.clock
    let beat   = ctx.beat

    if (!gate.connected) {
      if (play == 'loop' || play == 'bounce') head.run(0, 1, ctx.beat)
      else head.playing = false
    }

    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]
      let now

      if (phase.connected) {
        let d = phase[0][s] - this.phasePrev
        if (d < -0.5) d += 1
        else if (0.5 < d) d -= 1
        this.phasePrev = phase[0][s]
        now = clock += d
      } else now = beat

      if (gate.connected) head.gate(gate[0][s], play, now, 1)
      head.at(now, 1, len, play)

      this.x[s]    = head.pos / bar
      this.on[s]   = head.playing && 0 < len ? 1 : 0
      this.pass[s] = 0 < len ? Math.floor(head.e / len) : 0
    }

    this.clock = clock
  }


  process(inputs, outputs, ctx) {
    const nv  = ctx.voices.length
    const bar = ctx.barBeats

    this.where(inputs, ctx)

    // The curve and note ports nothing is playing, zeroed: a buffer is reused
    // block to block, so a lane switched off -- or emptied -- went on putting
    // out the last block it wrote (see playAudio, which does the same for its
    // own ports).  A curve port is a number a sample; a note port is lanes.
    for (const port of this.quiet) {
      const out = outputs[port]
      if (!out) continue

      for (let vo = 0; vo < out.length; vo++)
        if (Array.isArray(out[vo]))
          for (let l = 0; l < out[vo].length; l++) out[vo][l].fill(0)
        else out[vo].fill(REST)
    }

    for (const lane of this.lanes) {
      const out = outputs[`auto${lane.slot}`]
      if (!out) continue

      const clips = lane.clips
      const ends  = lane.ends

      // The REGION the position is in and where it stops being that region: a
      // clip, or the gap after one.  Looked up again only when the position
      // leaves it, which is a handful of times a block at most -- a clip
      // boundary is rare and the alternative is searching the lane 128 times
      // for an answer that did not change.  `lo` catches a seek backwards.
      let clip = null, hold = REST
      let lo = 0, hi = -1

      // Where the head has stopped, a lane holds what it was putting out there
      for (let s = 0; s < _BLOCK_; s++) {
        const x = this.x[s]      // ...in BARS, which is what a clip is placed in

        if (x < lo || hi <= x) {
          const j = clipAt(clips, x)

          if (0 <= j) {
            clip = clips[j]
            lo   = clip.at
            hi   = clipEnd(clip)

          } else {
            // A gap, or before the first clip: hold what the one before it was
            // putting out as it ended, and run to wherever the next one starts
            let p = -1
            while (p + 1 < clips.length && clips[p + 1].at <= x) p++

            clip = null
            hold = p < 0 ? REST : ends[p]
            lo   = p < 0 ? -Infinity : clipEnd(clips[p])
            hi   = p + 1 < clips.length ? clips[p + 1].at : Infinity
          }
        }

        const v = clip ? kindOf(clip).valueAt(clip, phaseOf(clip, x)) : hold

        for (let vo = 0; vo < nv; vo++) out[vo][s] = v
      }
    }

    this.playNotes(outputs, ctx, bar)
    this.playAudio(outputs, ctx, bar)
  }


  // The sample clips on every lane that has any.
  //
  // The placement is the clip spine's, as everything else here is: `phaseOf`
  // says how far into the file the region has reached, so a sample trims,
  // repeats and wraps exactly as a curve does.  Past the end of what it plays
  // it goes round again, always: a clip stretched beyond its own play region
  // repeats, which is what a clip stretched past its content means everywhere
  // else here (Joseph, 2026-09-22).  A `loop` switch saying otherwise was a
  // third account of the same thing -- the play region already says what part
  // of the file is heard, and a Sampler has its own play modes.
  //
  // Read straight, with linear interpolation between neighbours.  No rate and
  // no level of its own: what a sample plays and how loud it is are the
  // DOCUMENT's, one region at a time, and a clip-wide pair of knobs was a
  // second way to set `stretch` and `gain` (see engine/sampDoc.FX, and
  // audio/Sampler.js for the component that has pitch and grains too).
  playAudio(outputs, ctx, bar) {
    // EVERY lane's audio port, not only the ones with something to play: a
    // buffer is reused block to block, so a lane that stops having sample clips
    // -- one deleted, or audio that went away -- went on emitting the last
    // block it wrote, for ever.  The curve and note paths write every sample
    // either way, which is why this is the only port it could happen on.
    for (const slot of this.slots) {
      const out = outputs[`audio${slot}`]
      if (!out) continue

      // An audio buffer is [voice][channel][sample].  Clearing it is per
      // CHANNEL: `out[vo].fill(0)` replaces the channel arrays themselves with
      // zeroes and destroys the port (Joseph, 2026-09-20 -- and the first
      // version of this did exactly that, behind a test that modelled the
      // wrong shape).
      for (let vo = 0; vo < out.length; vo++)
        for (let ch = 0; ch < out[vo].length; ch++) out[vo][ch].fill(0)
    }

    for (const lane of this.audio) {
      const out = outputs[`audio${lane.slot}`]
      if (!out) continue

      const list = lane.clips.map(e => e.clip)
      const buf  = this.chans ??= new Float32Array(8)

      for (let s = 0; s < _BLOCK_; s++) {
        if (!this.on[s]) continue
        const x = this.x[s]

        const j = clipAt(list, x)
        if (j < 0) continue

        const e   = lane.clips[j]
        const c   = e.clip
        const src = e.src

        // HOW FAR THROUGH one time round this sample is, in bars, and then in
        // frames of audio at the tempo THIS SAMPLE is being played at.
        //
        // This is the only place the two units meet, and it is here rather than
        // anywhere it could be cached because the tempo is a signal: it can
        // move inside a block, and a source built against one tempo plays every
        // other at the wrong length.  One was cached, and every tempo but 120
        // came out wrong (Joseph, 2026-09-23).
        //
        // `phaseOf` is the clip's own reckoning -- the lane trim, the repeat,
        // and how far in the playhead is -- as 0..1 of one time round, so a
        // trimmed clip and a repeating one come through the same arithmetic as
        // a curve does (see clips.phaseOf, clips.barsOf).
        const bars = clipBars(c, bar)
        const spb  = this.barBeats / (ctx.bpm[s] / 60)

        // Past the end of the audio it reads as silence, which is what a loop
        // longer than its audio should sound like (see SampleSource)
        src.sampleAll(phaseOf(c, x, bar) * bars * spb * ctx.rate, buf)

        // ...and out to every channel the PORT has, from the ones the FILE has.
        // `sampleAll` writes as many as the window holds and no more, so a mono
        // clip left `buf[1]` untouched -- and `buf` is one scratch array for
        // every lane, so what stayed there was the last stereo clip's right
        // channel.  One lane's audio came out of another's, which is the
        // cross-talk Joseph heard (2026-09-21); with nothing else playing the
        // same clip was simply silent on the right.
        //
        // Fanned rather than zero-filled: a mono file is CENTRED, which is what
        // it means, and what the Sampler does by holding its window at the
        // port's width (see audio/Sampler._load).  Held at the file's here, so
        // a mono sample costs half the memory.
        const nch = src.chans

        for (let vo = 0; vo < out.length; vo++)
          for (let ch = 0; ch < out[vo].length; ch++)
            out[vo][ch][s] = buf[ch < nch ? ch : nch - 1]
      }
    }
  }


  // The note clips on every lane that has any, onto that lane's own voices.
  //
  // The placement is the same spine the curves go through -- which clip covers
  // this position, and how far into its content the region has reached -- so a
  // note pattern trims, repeats and wraps exactly as a curve does and none of
  // that is written twice (see engine/clips.phaseOf).
  playNotes(outputs, ctx, bar) {
    for (const lane of this.notes) {
      const out  = outputs[`note${lane.slot}`]
      const pool = ctx.pools?.get(`note${lane.slot}`)
      if (!out || !pool) continue

      const nv      = Math.min(lane.nv, out.length)
      const playing = this.playing ??= []
      playing.length = 0

      for (let s = 0; s < _BLOCK_; s++) {
        const x = this.x[s]

        const j = this.on[s] ? clipAt(lane.clips.map(e => e.clip), x) : -1
        const e = 0 <= j ? lane.clips[j] : null

        // Where in the pattern this sample is, as 0..1 of the content.
        // `phaseOf` answers that whatever the kind holds, so trims, regions and
        // repeats work the same for all of them -- and turning it back into a
        // POSITION is the kind's, because only the kind knows what its content
        // is measured in -- and `bar` is for a kind measured in beats, as a
        // sequence's steps are.
        const ph = e ? phaseOf(e.clip, x, bar) : 0

        // Which pass over the content this is.  The region wraps, so an index
        // into it cannot tell a loop coming round from standing still (see
        // algo/noteSched.stepAt) -- and the whole Lanes wraps too, so its own
        // pass is counted in, or a clip played once a time round would come
        // back at the same cycle.
        const cycle = e ? this.pass[s] * 65536 +
          Math.floor((x - e.clip.at) / clipSpan(e.clip, bar)) : 0

        if (e) e.kind.play(e, ph, out, s, lane,
          {nv, cycle, beats: this.barBeats, bps: ctx.bps[s], rand: this.rand,
            playing})
        else for (let v = 0; v < nv; v++) rest(out, v, s)
      }

      // Claim every voice that sounded, so the pool cannot retire one mid-note.
      // What happens AFTER the note is the pool's: it holds a voice through
      // ACTIVE -> GRACE -> IDLE for as long as anything downstream keeps it
      // live (see audio/PianoRoll.updateVoices, which learnt this the hard way).
      for (let v = 0; v < nv; v++)
        if (playing[v]) {
          pool.voices[v].state = ACTIVE
          pool.voices[v].live  = true
        }
    }
  }
}


const copy = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))
