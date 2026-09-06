import {sampleCurve} from '../algo/CurveShape.js'

// Automation lanes: a stack of breakpoint curves, each running over a length of
// its own and putting out 0..1 on an output of its own.  It starts as one lane
// and a spare output, and patching the spare reveals the next -- see
// engine/grow.js for how, and components/makeRoom.js for what happens to
// whatever is in the way.  Console grows the same way, on its inputs.
//
// A lane's curve is drawn over a fixed number of bars, kept with the shape (the
// `bars` in each lane's bag), so changing the song's length leaves every lane
// exactly where it was drawn; past its own end a lane holds its last value.
// The position IS the transport's, taken straight off ctx.beat, so every lane is
// locked to the arrangement and a seek moves them all without anything being
// told.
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

// A lane's own default, and what one is read as before it has been drawn on
const FLAT = [{t: 0, v: 0, c: 0}, {t: 1, v: 0, c: 0}]

// What a lane spans when its curve does not say.  Loading is where a curve
// without a length gets one -- the song's, which is what its points used to
// span (see engine/transport.js, fixLaneBars) -- so this is only a backstop for
// one that arrives from somewhere else entirely.
const BARS = 4

// Face geometry, in cells.  A lane is half a cell tall, so two share a row and
// a stack of them is half the footprint it would otherwise be; the odd one out
// at the end of a row leaves the other half empty, and one lane on its own takes
// the whole row rather than sitting in the top of it (see `soloUI` below).
const LABEL = 0.75    // the name column
const LANE  = 0.5     // a lane's own row
const PAD   = 0.03    // ...and what separates one lane's plot from the next
const DOT   = 0.12    // a port, for centring it on its lane
const TEXT  = 0.3     // the name field


export default class Automation {
  constructor(ctx) {
    this.curves = []      // working shapes, sorted, one per lane
    this.bars   = []      // ...how long each one is, in bars
    this.lanes  = 1       // ...and how many of them are in use
  }


  static get config() {
    return {
      name:      'Automation',
      cat:       'envelope',
      width:     3,
      height:    1,        // a row of two lanes; `grow` keeps this in step
      voiceless: true,     // one lane value, the same for every voice
      grow: {count: 'lanes', port: 'out', side: 'output', max: LANES, y: LANE,
        noun: 'lane'},
      // Lanes run the length of an arrangement, so the width is worth having;
      // the height is the lane count's, and the grip leaves a grown axis alone
      // (see ResizeGridAction).
      resize: {minX: 3, minY: 1, maxX: 24, maxY: Math.ceil(LANES * LANE)},
      // Persistent, edited via the `edit` command.  Each lane is a bag of its
      // own -- {points, bars} -- so the Curve view reads and patches it exactly
      // as it does a Curve's (see uiElement.elValue), and a lane saved to the
      // library carries its length with it.  `snap` and `laneH` are editor prefs
      // that ride along so they survive close and reload, as a Curve's do.
      data: {lanes: 1, labels: [], curves: [], snap: true, laneH: 60},

      // What a lane's two elements are called.  One name for every lane, not
      // one per lane: they are the same thing repeated, and which lane an
      // element shows is its `data` path's business, not its name's (see
      // audio/BeatSeq.js, whose lanes share `lane` for the same reason).
      state: {label: {}, curve: {}},
    }
  }


  // What lane `i` owns.  Only the lanes there are exist -- plus the spare one
  // whose port is the reach for the next (see engine/strips.js) -- so an
  // Automation with two lanes costs two lanes rather than 64.
  static strip(i) {
    return {outputs: {[`out${i}`]: {type: 'signal', base: 'out'}}}
  }


  // ...and how lane `i` is drawn.  Computed from the index rather than stepped
  // from a template, because the spare's solo geometry belongs to lane 1 alone
  // and a template has no way to say that (see engine/faces.js, buildFace).
  static stripFace(i) {
    const y = i * LANE      // the top of this lane

    // Only lane 1's port can be the spare while there is a single lane, and
    // where it waits then is the bottom of a whole row rather than of half of
    // one.  Every other lane's is left alone: lane 0's is shown as itself.
    const solo = i == 1 ? {soloUI: {t: 1 - PAD - DOT}} : null

    return [{
      // Centred on its own lane, so which port drives which is never in doubt.
      // In cells, not the px the default port layout uses: a lane is a fraction
      // of a cell, so cells are what keep the dot on its lane at any count.
      //
      // While it is the spare its lane does not exist yet, so it waits at the
      // bottom of the last one -- visible, and where the lane it would add is
      // about to appear (see `spareUI` in engine/grow.js).
      ui: 'port', output: `out${i}`, spare: true,
      units: 'cells', r: -0.13, t: y + (LANE - DOT) / 2,
      spareUI: {t: y - PAD - DOT}, ...solo,

    }, {
      state: 'label', ui: 'text', data: 'labels', index: i,
      placeholder: `${i + 1}`,
      l: 0.02, t: y + (LANE - TEXT) / 2, w: LABEL, h: TEXT,

    }, {
      // `song` puts the transport's position on it instead of a play head's,
      // and `media` lets a library curve be dropped on one lane.  See
      // components/AutomationEditor.vue for what clicking one opens.
      //
      // The one lane there is has the row to itself; every other count draws
      // half a row each (see growEl).
      state: 'curve', ui: 'curve', data: 'curves', index: i, song: true,
      media: ['curve'],
      l: LABEL + 0.04, t: y + PAD, r: 0.03, h: LANE - 2 * PAD,
      soloUI: {h: 1 - 2 * PAD},
    }]
  }


  // The config.data arrays holding one entry per lane, for a lane inserted or
  // deleted in the middle (see engine/strips.js).  A lane never drawn on has no
  // bag at all, which is what the Curve view reads as an empty one.
  static get stripLists() {
    return [
      {at: ['labels'], blank: () => ''},
      {at: ['curves'], blank: () => null},
    ]
  }


  // Rebuild the working shapes whenever config.data changes.  A lane past the
  // count is not drawn and so cannot be wired to; running it would be a curve
  // sampled 128 times a block for nobody.
  onEdit(config) {
    this.lanes  = Math.max(1, Math.min(LANES, Math.round(config.data.lanes ?? 1)))
    const lanes = config.data.curves || []

    this.curves = lanes.map(lane => {
      const pts = lane?.points
      return Array.isArray(pts) && pts.length
        ? pts.slice().sort((a, b) => a.t - b.t) : FLAT
    })
    this.bars = lanes.map(lane => 0 < lane?.bars ? lane.bars : BARS)
  }


  process(inputs, outputs, ctx) {
    const nv  = ctx.voices.length
    const bar = ctx.barBeats

    for (let i = 0; i < this.lanes; i++) {
      const out = outputs[`out${i}`]
      if (!out) continue

      const pts  = this.curves[i] || FLAT
      const span = (this.bars[i] ?? BARS) * bar     // the lane's length, in beats
      let now    = ctx.beat

      for (let s = 0; s < _BLOCK_; s++) {
        now += ctx.bps[s]

        // Past its end the lane holds its last value: the curve is over, and a
        // wrap back to the start would be a jump nothing asked for.
        const v = sampleCurve(pts, now < 0 ? 0 : span < now ? 1 : now / span)

        for (let vo = 0; vo < nv; vo++) out[vo][s] = v
      }
    }
  }
}
