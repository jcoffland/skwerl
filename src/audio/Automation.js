import {sampleCurve} from '../algo/CurveShape.js'
import {sortClips, clipAt, clipEnd, endValues, phaseOf, REST}
  from '../engine/clips.js'

// Automation lanes: a stack of them, each a stretch of the arrangement with
// curve CLIPS on it and an output of its own.  It starts as one lane and a
// spare output, and patching the spare reveals the next -- see engine/grow.js
// for how, and components/makeRoom.js for what happens to whatever is in the
// way.  Console grows the same way, on its inputs.
//
// A clip has a place on the lane, a length of its own, and a curve with a
// length of its own; run past that and the curve repeats.  Between clips the
// lane holds the last value it put out, and before the first one it puts out
// zero.  That arithmetic is engine/clips.js, which the editor draws and edits
// through as well, so the two cannot come to different answers about what a
// lane is doing.
//
// Nothing here is a function of the song's length: a clip is where it was put
// and as long as it was made, and moving the arrangement's end moves neither
// (see docs/Automation_Clips.md).  The position IS the transport's, taken
// straight off ctx.beat, so every lane is locked to the arrangement and a seek
// moves them all without anything being told.
//
// Bars means beats, even in a song whose end is set in time: beats are what the
// transport counts whatever its end is measured in, and turning a length in
// bars into one in seconds would need a tempo held fixed for the length of the
// arrangement, which is not a thing that can be assumed.
//
// A lane is CREATED when it is counted, plus one spare whose port is the reach
// for the next: see engine/strips.js, which owns that, and grow.js for what is
// drawn.  So an Automation costs the lanes it has rather than all 64 of them.

const LANES = 64

// A clip's own default, and what one is read as before it has been drawn on
const FLAT = [{t: 0, v: 0, c: 0}, {t: 1, v: 0, c: 0}]

const shapeOf = pts =>
  Array.isArray(pts) && pts.length ? pts.slice().sort((a, b) => a.t - b.t) : FLAT

// Face geometry, in cells.  A lane is half a cell tall, so two share a row and
// a stack of them is half the footprint it would otherwise be; the odd one out
// at the end of a row leaves the other half empty, and one lane on its own takes
// the whole row rather than sitting in the top of it (see `row` below).
const LABEL = 0.75    // the name column
const LANE  = 0.5     // a lane's own row
const PAD   = 0.03    // ...and what separates one lane's plot from the next
const DOT   = 0.12    // a port, for centring it on its lane
const TEXT  = 0.3     // the name field

// What one lane is worth at a count of `n`, and the top of lane `i` -- the one
// lane there is has the whole row rather than the top half of it
const row = n => n < 2 ? 1 : LANE
const top = (i, n) => i * row(n)


// How lane `i` of `n` is drawn.  `#` is the lane index and every place on the
// lane is a function of the pair, which is what makes these one element per
// lane rather than three elements (see engine/faces.js, stripEl).
const LANE_UI = [{
  // Centred on its own lane, so which port drives which is never in doubt.  In
  // cells, not the px the default port layout uses: a lane is a fraction of a
  // cell, so cells are what keep the dot on its lane at any count.
  //
  // Past the count it is the SPARE, whose lane does not exist yet, so it waits
  // at the bottom of the last one -- visible, and where the lane it would add
  // is about to appear.  Drawn on its own lane it would be a lane below the
  // box, where the component clips it.
  ui: 'port', output: 'out#', spare: true, units: 'cells', r: -0.13,
  t: (i, n) => i < n ? top(i, n) + (LANE - DOT) / 2 : top(i, n) - PAD - DOT,

}, {
  // Read-only here: a lane is NAMED in the editor, which is where its name sits
  // beside the lane it belongs to.  The face only says which lane is which, and
  // says it the same way whether the name was typed or borrowed from what the
  // lane drives (see ui/TextCtrl.vue, portDests.stripLabel).
  state: 'label', ui: 'text', data: 'labels', index: i => i, readonly: true,
  placeholder: i => `${i + 1}`,
  l: 0.02, t: (i, n) => top(i, n) + (LANE - TEXT) / 2, w: LABEL, h: TEXT,

}, {
  // `song` puts the transport's position on it instead of a play head's, and
  // `media` lets a library curve be dropped on one lane.  See
  // components/AutomationEditor.vue for what clicking one opens.
  //
  // Addressed as one CLIP -- `['clips', lane]` and an index into it -- rather
  // than as the lane, so what this element holds is a bag of points exactly as
  // it always was, and every mechanism that reads or writes an element's bag
  // goes on working without knowing a lane holds several (see
  // uiElement.elPath, ui/mediaHolder.js).  `stripEl` resolves a function for
  // any key, which is what lets the lane index reach `data`.
  state: 'curve', ui: 'curve', data: i => ['clips', i], index: 0, song: true,
  media: ['curve'],
  l: LABEL + 0.04, t: (i, n) => top(i, n) + PAD, r: 0.03,
  h: (i, n) => row(n) - 2 * PAD,
}]


export default class Automation {
  constructor(ctx) {
    this.clips = []       // working clips, sorted, one list per lane
    this.ends  = []       // ...what each one is worth as it ends, for the gaps
    this.lanes = 1        // ...and how many lanes are in use
  }


  static get config() {
    return {
      // RETIRED.  Lanes replaced this (see docs/Lanes.md, upgrade.RETIRED), and
      // every project holding one is converted on the way in -- so this class
      // can no longer appear in a patch, and it is not offered in the palette.
      //
      // Not `internal`, which says the ENGINE makes one for itself and is a
      // different claim (see engine/ComponentRegistry.js).  This is a class on
      // its way out, kept for one reason: `test/grow.js` is written against it.
      // It was the only component that grew IMPLICITLY on a wired OUTPUT --
      // half of what strips.js does -- and the suite reads that machinery
      // through this face's geometry.  Re-pointing those tests at OutputSelect,
      // the other implicit output-grower, is what lets this file go; deleting
      // it before then would delete the coverage with it.
      retired: true,

      voiceless: true,     // one lane value, the same for every voice
      // How many lanes there are, which is what decides the port set (see
      // engine/strips.js).  How tall a lane IS, and which wire reveals the
      // next, are layout and live on the face below.
      grow: {count: 'lanes', max: LANES},
      // Persistent, edited via the `edit` command.  `clips` is one LIST per
      // lane, sorted and non-overlapping, and each clip in it is a bag of its
      // own -- {at, len, off, bars, points, name} -- so the Curve view reads and
      // patches one exactly as it does a Curve's (see uiElement.elValue), and a
      // clip saved to the library carries its curve's length with it.  `snap`
      // and `laneH` are editor prefs that ride along so they survive close and
      // reload, as a Curve's do.
      data: {lanes: 1, labels: [], clips: [], snap: true, laneH: 60},

      // One output per lane: `#` is the lane index, so this is `out0`, `out1`,
      // ... up to the count (see engine/strips.js)
      outputs: {'out#': {type: 'signal'}},

      // What a lane's two elements are called.  One name for every lane, not
      // one per lane: they are the same thing repeated, and which lane an
      // element shows is its `data` path's business, not its name's (see
      // audio/BeatSeq.js, whose lanes share `lane` for the same reason).
      state: {label: {}, curve: {}},

      // Its layout stays here rather than in a file: a lane's place is a
      // function of the index and the count, which data cannot hold (see
      // engine/faces.js).
      face: {
        name:   'Automation',
        cat:    'envelope',
        width:  3,
        height: 1,      // a row of two lanes; `grow` keeps this in step
        grow:   {port: 'out', side: 'output', y: LANE, noun: 'lane'},

        // Lanes run the length of an arrangement, so the width is worth having;
        // the height is the lane count's, and the grip leaves a grown axis
        // alone (see ResizeGridAction).
        resize: {minX: 3, minY: 1, maxX: 24, maxY: Math.ceil(LANES * LANE)},

        ui: LANE_UI,
      },
    }
  }




  // The config.data arrays holding one entry per lane, for a lane inserted or
  // deleted in the middle (see engine/strips.js).  A lane never drawn on has an
  // empty clip list, which is a lane that puts out nothing.
  static get stripLists() {
    return [
      {at: ['labels'], blank: () => ''},
      {at: ['clips'],  blank: () => []},
    ]
  }


  // Rebuild the working clips whenever config.data changes.  A lane past the
  // count is not built at all: it is not drawn and so cannot be wired to, and
  // running it would be a curve sampled 128 times a block for nobody.
  //
  // Sorted here rather than trusted, since a file can hold them in any order,
  // and the points sorted with them for the same reason (see
  // CurveShape.sampleCurve, which binary-searches and so needs them ordered).
  onEdit(config) {
    this.lanes  = Math.max(1, Math.min(LANES, Math.round(config.data.lanes ?? 1)))
    const lanes = config.data.clips || []

    this.clips = []
    this.ends  = []

    for (let i = 0; i < this.lanes; i++) {
      const list = sortClips((lanes[i] || [])
        .filter(c => c && 0 < c.len)
        .map(c => ({...c, points: shapeOf(c.points)})))

      this.clips.push(list)
      this.ends.push(endValues(list))
    }
  }


  process(inputs, outputs, ctx) {
    const nv  = ctx.voices.length
    const bar = ctx.barBeats

    for (let i = 0; i < this.lanes; i++) {
      const out = outputs[`out${i}`]
      if (!out) continue

      const clips = this.clips[i]
      const ends  = this.ends[i]
      let now     = ctx.beat

      // The REGION the position is in and where it stops being that region: a
      // clip, or the gap after one.  Looked up again only when the position
      // leaves it, which is a handful of times a block at most -- a clip
      // boundary is rare and the alternative is searching the lane 128 times
      // for an answer that did not change.  `lo` catches a seek backwards.
      let clip = null, hold = REST
      let lo = 0, hi = -1

      for (let s = 0; s < _BLOCK_; s++) {
        now += ctx.bps[s]
        const x = now / bar        // ...in BARS, which is what a clip is placed in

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

        const v = clip ? sampleCurve(clip.points, phaseOf(clip, x)) : hold

        for (let vo = 0; vo < nv; vo++) out[vo][s] = v
      }
    }
  }
}
