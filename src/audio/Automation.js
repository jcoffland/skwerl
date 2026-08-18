import {sampleCurve} from '../algo/CurveShape.js'
import {NO_END}      from '../engine/transport.js'

// Automation lanes: a stack of breakpoint curves, each spanning the whole song
// and putting out 0..1 on an output of its own.  It starts as one lane and a
// spare output, and patching the spare reveals the next -- see engine/grow.js
// for how, and components/makeRoom.js for what happens to whatever is in the
// way.  Console grows the same way, on its inputs.
//
// A lane is a Curve permanently in `Song` time base, which is what lets the DSP
// be this short: there is no play head, no gate and no rate.  The position IS
// the transport's, taken straight off ctx (beats, or seconds for a song set in
// time), so every lane is locked to the arrangement and a seek moves them all
// without anything being told.
//
// Every lane exists from the start -- the count only decides how many are drawn
// -- so growing is a UI change and nothing else.

const LANES = 16

// A lane's own default, and what one is read as before it has been drawn on
const FLAT = [{t: 0, v: 0, c: 0}, {t: 1, v: 0, c: 0}]

// Face geometry, in cells of the lane's own row
const LABEL = 0.75    // the name column


export default class Automation {
  constructor(ctx) {
    this.curves = []      // working shapes, sorted, one per lane
    this.lanes  = 1       // ...and how many of them are in use
  }


  static get config() {
    const config = {
      name:      'Automation',
      cat:       'envelope',
      width:     6,
      height:    1,        // a lane; `grow` keeps this in step
      voiceless: true,     // one lane value, the same for every voice
      grow: {count: 'lanes', port: 'out', side: 'output', max: LANES, y: 1},
      // Lanes are as long as the song, so the width is worth having; the height
      // is the lane count's, and the grip leaves a grown axis alone (see
      // ResizeGridAction).
      resize: {minX: 3, minY: 1, maxX: 24, maxY: LANES},
      // Persistent, edited via the `edit` command.  Each lane is a bag of its
      // own so the Curve view reads and patches it exactly as it does a Curve's
      // (see uiElement.elValue).  `snap` and `laneH` are editor prefs that ride
      // along so they survive close and reload, as a Curve's do.
      data:      {lanes: 1, labels: [], curves: [], snap: true, laneH: 60},
      outputs:   {},
      ui:        [],
    }

    const ui = config.ui

    for (let i = 0; i < LANES; i++) {
      config.outputs[`out${i}`] = {type: 'signal'}

      ui.push({
        // At the top of its own lane, so which port drives which is never in
        // doubt.  In cells, not the px the default port layout uses: a lane is a
        // cell tall, so cells are what keep the dot on its lane at any count.
        //
        // While it is the spare its lane does not exist yet, so it waits at the
        // bottom of the last one -- visible, and where the lane it would add is
        // about to appear (see `spareUI` in engine/grow.js).
        ui: 'port', output: `out${i}`, grow: i, spare: true,
        units: 'cells', r: -0.13, t: i + 0.12, w: 0.12, h: 0.12,
        spareUI: {t: i - 0.28},

      }, {
        ui: 'text', data: 'labels', index: i, grow: i, placeholder: `${i + 1}`,
        l: 0.02, t: i + 0.06, w: LABEL, h: 0.3,

      }, {
        // `song` puts the transport's position on it instead of a play head's,
        // and `media` lets a library curve be dropped on one lane
        ui: 'curve', data: 'curves', index: i, grow: i, song: true,
        media: ['curve'],
        l: LABEL + 0.04, t: i + 0.04, r: 0.03, h: 0.92,
      })
    }

    return config
  }


  reset() {}


  // Rebuild the working shapes whenever config.data changes.  A lane past the
  // count is not drawn and so cannot be wired to; running it would be a curve
  // sampled 128 times a block for nobody.
  onEdit(config) {
    this.lanes  = Math.max(1, Math.min(LANES, Math.round(config.data.lanes ?? 1)))
    this.curves = (config.data.curves || []).map(lane => {
      const pts = lane?.points
      return Array.isArray(pts) && pts.length
        ? pts.slice().sort((a, b) => a.t - b.t) : FLAT
    })
  }


  process(inputs, outputs, ctx) {
    // Where the song ends, in whichever unit it was set in.  Turning one into
    // the other would need a tempo held fixed for the length of the
    // arrangement, so a timed song is measured in seconds and one in bars in
    // beats -- as Curve's Song base does it.  A song with no end has nothing to
    // span, so lanes fall back to a fixed window and still run (see NO_END).
    const span = ctx.songLength || NO_END
    const secs = ctx.songLength && ctx.songTimed
    const nv   = ctx.voices.length
    const at0  = secs ? ctx.songTime : ctx.beat

    for (let i = 0; i < this.lanes; i++) {
      const out = outputs[`out${i}`]
      if (!out) continue

      const pts = this.curves[i] || FLAT
      let now   = at0

      for (let s = 0; s < _BLOCK_; s++) {
        if (secs) now = ctx.songTime + s * ctx.invRate
        else now += ctx.bps[s]

        // Past the end the lane holds its last value: the song is over, and a
        // wrap back to the start would be a jump nothing asked for.
        const v = sampleCurve(pts, now < 0 ? 0 : span < now ? 1 : now / span)

        for (let vo = 0; vo < nv; vo++) out[vo][s] = v
      }
    }
  }
}
