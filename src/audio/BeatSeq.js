import {beatsFor} from '../engine/MusicalTime.js'
import {GATE, VEL}  from '../engine/note.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'
import {BLANK_SEQ, laneCount, seqOf, upgradeSeqData}
  from '../engine/seqData.js'

const LANES = 128
const GAP   = 1   // samples the gate is forced low at each step onset

// Face geometry, in cells.  A lane is half a cell tall, so two of them share a
// row and a stack is half the footprint it would otherwise be; the one lane
// there is takes the whole row rather than sitting in the top of it (see `row`
// below).  The layout is Automation's (see
// audio/Automation.js), a step grid in place of the curve and a second port.
const LABEL = 0.75    // the name column
const LANE  = 0.5     // a lane's own row
const PAD   = 0.03    // ...and what separates one lane's grid from the next
const DOT   = 0.12    // a port, for centring it on its lane
const SPLIT = 0.04    // half the gap between a lane's two ports
const TEXT  = 0.3     // the name field

// What one lane is worth at a count of `n`, the top of lane `i`, and the middle
// of it -- the one lane there is has a whole row rather than the top half of one
const row = n => n < 2 ? 1 : LANE
const top = (i, n) => i * row(n)
const mid = (i, n) => top(i, n) + row(n) / 2


// How lane `i` of `n` is drawn.  `#` is the lane index and every place on the
// lane is a function of the pair, which is what makes these four elements one
// per lane (see engine/faces.js, stripEl).
const LANE_UI = [{
  ui: 'port', output: 'note#', units: 'cells',
  r: -0.13, t: (i, n) => mid(i, n) - DOT / 2,

}, {
  state: 'label', ui: 'text', data: 'labels', index: i => i,
  placeholder: i => `${i + 1}`,
  l: 0.02, t: (i, n) => mid(i, n) - TEXT / 2, w: LABEL, h: TEXT,

}, {
  // The lane's own steps, which live in whichever bank is on show -- the
  // '@bank' segment is read from the data itself (see uiElement.elPath).
  // Clicking one opens the whole stack, since a lane is only worth anything
  // against the others (see components/BeatSeqEditor.vue).
  ui: 'beatseq', state: 'lane', data: ['banks', '@bank', 'seqs'],
  index: i => i, media: ['seq'],
  l: LABEL + 0.04, t: (i, n) => top(i, n) + PAD, r: 0.03,
  h: (i, n) => row(n) - 2 * PAD,
}]


// A stack of velocity step sequencers on one clock.
//
// Each lane is a pattern of its own length with a gate and a velocity output of
// its own; the step size and the play mode are the component's, so the lanes
// line up bar for bar however long each one is.  A shorter lane simply runs out
// -- it wraps on its own steps, and the grid draws the rest of the row empty.
//
// Per-step velocities and gate lengths live in config.data (persisted) and are
// edited via the generic `edit` command; a BANK is one whole stack, so
// switching banks changes every lane together (see engine/seqData.js).  The
// audio side tracks a position in steps per lane (see PlayHead) and emits a
// gate + velocity pair for each.  The gate drops for GAP samples at every onset
// so repeated steps retrigger a downstream envelope, and stays up for the
// step's length whenever it has velocity.
//
// `gate` starts it and `play` says what follows.  With no gate wired the
// looping modes free-run against the song's own beat count, so every pattern
// lands on the transport's grid whatever its length and whenever it was added.
//
// Lanes are CREATED, not revealed: a lane's ports and its row of the face come
// into being when it is added and go when it is deleted (see engine/strips.js),
// so a two-lane beat costs two lanes rather than 128.
export default class BeatSeq {
  constructor(ctx) {
    this.gateBuf = new Float32Array(_BLOCK_)
    this.velBuf  = new Float32Array(_BLOCK_)
    this.now     = new Float64Array(_BLOCK_)  // the shared clock, in beats
    this.pos     = new Float32Array(LANES)    // where each lane is, for the UI
    this.bytes   = new Uint8Array(this.pos.buffer)
    this.shown   = this.bytes.subarray(0, 4)  // ...the part of it in use
    this.lanes   = 1                // all replaced by onEdit()
    this.seqs    = []               // {steps, vels, lens} per lane
    this.state   = []               // what each lane is playing right now
    this.ports   = []               // `note<i>` port name, per lane
    this.stepBeats = 1
    this.reset()
  }


  static get config() {
    return {
      // No voice of its own: a pattern is one decision however many notes are
      // held, so a wired gate must not drag it -- and everything downstream of
      // it -- into running once per voice.
      voiceless: true,
      // How many lanes there are, which is what decides the port set (see
      // engine/strips.js).  `explicit` is here too: a lane is added by ASKING
      // rather than by wiring, so the count is not a consequence of anything
      // the face does.  How tall a lane IS is layout, below.
      grow: {count: 'lanes', explicit: true, max: LANES},

      inputs: {
        phase: {type: 'signal'},       // clock; the internal groove if unwired
        gate:  {type: 'signal', note: 'gate'},       // rising edge = play from the top
        play:  playInput('loop'),
      },

      // A gate and a velocity per lane: `#` is the lane index, so this is
      // `gate0`/`vel0`, `gate1`/`vel1`, ... up to the count (see
      // engine/strips.js)
      // A lane IS a note -- when it fires and how hard -- so it leaves as one,
      // and a drum takes it on a single wire (see engine/note.js).
      outputs: {'note#': {type: 'note'}},

      // A lane's steps and a lane's name field: one name for the whole stack
      // rather than one per lane, since which lane an element shows is its
      // `data` path's business (see the strip below).  One playhead message
      // carries every lane's position, so `lane` is what that is pushed to.
      state: {lane: {}, label: {}},

      // Persistent, edited via the `edit` command.  A bank holds one pattern
      // per lane: one velocity (0-1) per step, 0 = rest, and one gate length
      // (0-1 of a step, default 1 = held right up to the next onset).  Values
      // past `steps` are kept, so shrinking a pattern and growing it again is
      // non-destructive.  `div` is the step size, a note division shared by
      // every lane; it is a setting, not a modulation target.
      data: {
        lanes:  1,
        labels: [],
        div:    '1/16',
        bank:   0,
        banks:  [{seqs: [BLANK_SEQ()]}],
      },

      // Its layout stays here rather than in a file: a lane's place is a
      // function of the index and the count, which data cannot hold (see
      // engine/faces.js).
      face: {
        name:   'Beat Seq',
        cat:    'note',
        width:  3,
        height: 1,      // a row of two lanes; `grow` keeps this in step
        grow:   {y: LANE, noun: 'lane'},

        // The height is the lane count's, and the grip leaves a grown axis
        // alone (see ResizeGridAction)
        resize: {minX: 3, minY: 1, maxX: 24, maxY: Math.ceil(LANES * LANE)},

        // The data settings above, for the inspector's generic control list.
        // How long a lane is belongs to the lane, so it lives in the editor.
        controls: [
          {path: ['div'], label: 'Step', ui: 'select',
            choices: ['<divisions>']},
        ],

        ui: LANE_UI,
      },
    }
  }


  // What lane `i` owns.  Its ports sit on its own row so which drives which is
  // never in doubt -- in cells, not the px the default port layout uses, since
  // that stacks them at a pitch of its own and a lane's have to land on the
  // lane (see audio/Automation.js).  The gate is the upper of the pair, as it
  // is the one a lane is usually taken by.


  // The config.data arrays holding one entry per lane.  A lane's seq is one per
  // BANK -- every bank has a pattern for it -- so deleting a lane takes its
  // pattern out of each of them (see engine/strips.js).
  static get stripLists() {
    return [
      {at: ['labels'], blank: () => ''},
      {at: ['banks', '*', 'seqs'], blank: BLANK_SEQ},
    ]
  }


  // Transport and runtime state only; the patterns come from onEdit()
  reset() {
    for (const st of this.state) {
      st.head.reset()
      st.step  = -1
      st.cycle = 0
      st.gap   = 0
      st.vel   = 0
      st.len   = 1
    }

    this.clock     = 0          // beats, from a wired phase input
    this.phasePrev = 0          // last clock phase, for delta integration
  }


  onEdit(config) {
    // The old single-pattern shape, wherever it still comes from -- an undo
    // that puts a component back, a paste, a library entry -- read as the lane
    // model and WRITTEN BACK, so the UI is handed the same shape the DSP is
    // (the config it gets is this one; see AudioGraph.onAddComponent).  A
    // project's wires need the same treatment, which only the project can do
    // (see engine/seqData.js, fixBeatSeqs).
    const data = upgradeSeqData(config.data)
    if (data) config.data = data

    this.lanes = Math.max(1, Math.min(LANES, laneCount(config.data)))
    this.seqs  = []

    for (let i = 0; i < this.lanes; i++) {
      // seqOf, not the bank's array: a lane that has never been written to has
      // no bag of its own, and what it plays is a blank pattern rather than a
      // one step one
      const seq = seqOf(config.data, i)

      this.seqs.push({
        steps: Math.max(1, Math.round(seq.steps || 0)),
        vels:  seq.vels ?? [],
        lens:  seq.lens ?? [],
      })

      // A lane added is a lane that has never played; the ones already here
      // keep where they are, so adding one does not restart the beat
      if (this.state.length <= i) {
        this.state.push({head: new PlayHead, step: -1, cycle: 0, gap: 0,
          vel: 0, len: 1})
        this.ports.push(`note${i}`)
      }
    }

    // A lane deleted takes its runtime state with it.  Only ever from the top:
    // the lanes are positions, so deleting one from the middle is the ones
    // above it coming down a place (see engine/strips.js), and each keeps the
    // state of the position it now holds.
    this.state.length = this.ports.length = this.lanes

    // Step length in beats (see MusicalTime), shared by every lane -- which is
    // what makes their beats line up whatever each one's length
    this.stepBeats = Math.max(1e-6, beatsFor(config.data.div) ?? 0.25)
    this.shown     = this.bytes.subarray(0, this.lanes * 4)
  }


  update(config, ctx) {ctx.update(config.state.lane._index, this.shown)}


  process(inputs, outputs, ctx) {
    const phase = inputs.phase
    const now   = this.now
    let clock   = this.clock
    let beat    = ctx.beat

    // The clock, once for the block.  A wired phase is a per-beat position with
    // no absolute count, so its beats are accumulated here -- and exactly once,
    // however many lanes are following it; ctx.beat is the song's own count,
    // which is what an ungated pattern locks to.
    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]

      if (phase.connected) {
        let d = phase[0][s] - this.phasePrev
        if (d < -0.5) d += 1
        else if (0.5 < d) d -= 1
        this.phasePrev = phase[0][s]
        now[s] = clock += d

      } else now[s] = beat + ctx.grooveOut[s]
    }

    this.clock = clock

    // Steps per beat: what the division is worth, with no rate of its own.  A
    // pattern is run faster or slower by the clock it is given.
    const rate = 1 / this.stepBeats

    for (let i = 0; i < this.lanes; i++) this._lane(i, rate, inputs, outputs, ctx)
  }


  _lane(i, rate, inputs, outputs, ctx) {
    const seq   = this.seqs[i]
    const st    = this.state[i]
    const head  = st.head
    const steps = seq.steps
    const gate  = this.gateBuf
    const vel   = this.velBuf
    const now   = this.now
    const play  = inputs.play
    const trig  = inputs.gate
    const gated = trig.connected

    // Ungated, the looping modes free-run from the song's own beat 0; trigger
    // and one-shot have nothing to start them, so they sit idle
    if (!gated) {
      if (play == 'loop' || play == 'bounce') head.run(0, rate, ctx.beat)
      else head.playing = false
    }

    for (let s = 0; s < _BLOCK_; s++) {
      const at = now[s]

      if (gated) head.gate(trig[0][s], play, at, rate)
      head.at(at, rate, steps, play)

      // Onset: a new step, or the same one entered again -- a one step pattern,
      // a loop wrap or a bounce turnaround must still retrigger.  `e` is
      // unwrapped, so its pass count catches what the step index cannot.
      const step  = Math.min(steps - 1, Math.floor(head.pos))
      const cycle = Math.floor(head.e / steps)

      if (step != st.step || cycle != st.cycle) {
        st.step  = step
        st.cycle = cycle
        st.gap   = GAP
        st.vel   = seq.vels[step] || 0
        st.len   = seq.lens[step] ?? 1
      }

      // Held for the step's length, so a short step ends before the next onset
      if (0 < st.gap) {
        st.gap--
        gate[s] = 0

      } else gate[s] = head.playing && 0 < st.vel &&
        head.pos - step < st.len ? 1 : 0

      vel[s] = st.vel
    }

    const out   = outputs[this.ports[i]]
    this.pos[i] = head.pos / steps

    // A lane has no pitch of its own, so `freq` and `pres` stay at 0: what a
    // drum wants off one is the trigger and how hard (see engine/note.js).
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) {
        out[vo][GATE].set(gate)
        out[vo][VEL].set(vel)
      }
  }
}
