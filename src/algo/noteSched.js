import {GATE, FREQ, VEL, PRES} from '../engine/note.js'

// Turning a pattern of notes into what the voices of a pool are doing.
//
// Two halves, and both are hard-won rather than obvious, which is why they live
// here rather than in the component that first needed them:
//
//   slotsFor   which VOICE each note is given, so the notes on one voice never
//              overlap and a lookup stays a binary search
//   emit       what a voice's note lane holds this sample -- the gate's rising
//              edge, the glide ramp, and the two things rolled per onset
//
// A Piano Roll drives them over its own pattern and its play modes; a Lanes
// lane drives them over the note clips on it, against a pool of its own (see
// docs/Lanes.md).  Both get the same answer for the same notes, because it is
// the same code and not a second copy of it.
//
// Nothing here knows about clips, play heads, gates or the transport: it is
// given a position in beats and told to write one sample.

export const noteFreq = n => 440 * Math.pow(2, (n - 69) / 12)

const clamp01 = x => x < 0 ? 0 : 1 < x ? 1 : x


// What one voice is holding between samples.  A pattern's notes carry their own
// values; this is what SURVIVES from one sample to the next -- a glide in
// progress, and the two values rolled once per onset.
export const newHold = () => ({
  curT: null, freq: 0, vel: 0, pres: 0,
  gFrom: 0, gTo: 0, gTime: 0, gPos: 0, live: true, rvel: 0,
})


// A note per voice, laid out so no voice ever holds two at once.
//
// Where every voice is busy, the one with the widest room -- before this note
// and after whatever the wrap brings back, whichever of the two is tighter --
// takes it.  Negative room before it is a STEAL, which cuts the note it takes
// the voice from short, so a voice whose last note starts at this very instant
// is no candidate at all: there would be nothing left of it.  Where none of
// them is (a chord bigger than the voice count) the note that does not fit is
// the one dropped, rather than both being lost.
export function slotsFor(notes, len, maxVoices) {
  const slots    = []
  const voiceEnd = []
  const voiceOn  = []   // each voice's first onset: what the wrap brings back

  // A note with no pitch is not a note: `noteFreq` of one is NaN, and a NaN on
  // the freq lane is a NaN in the bus (see docs, the NaN trap)
  const list = (notes ?? [])
    .filter(n => 0 < n.dur && isFinite(n.note))
    .slice()
    .sort((a, b) => a.t - b.t)

  for (const n of list) {
    const end = Math.min(n.t + n.dur, len)
    if (end <= n.t) continue

    let v = -1

    if (voiceEnd.length < maxVoices) {          // one not used yet
      v = voiceEnd.length
      voiceEnd.push(0)
      voiceOn.push(n.t)
      slots.push([])

    } else {
      let best = -Infinity

      for (let i = 0; i < voiceEnd.length; i++) {
        const prev = slots[i][slots[i].length - 1]
        if (prev.t == n.t) continue

        const room = Math.min(n.t - voiceEnd[i], len - end + voiceOn[i])

        if (best < room) {
          best = room
          v    = i
        }
      }

      if (v < 0) continue
    }

    // Keep each voice non-overlapping so lookup stays a binary search
    const slot = slots[v]
    if (slot.length && n.t < slot[slot.length - 1].end)
      slot[slot.length - 1].end = n.t

    slot.push({
      t:    n.t,
      end,
      freq:  noteFreq(n.note),
      vel:   n.vel ?? 0.8,
      pres:  n.pres ?? 0,
      glide: (n.glide ?? 0) * n.dur,   // portamento time, in beats
      // Decided per PASS rather than stored: how likely this note is to sound
      // at all, and how far its velocity may wander from `vel`
      chance: n.chance ?? 1,
      range:  n.range ?? 0,
    })
    voiceEnd[v] = end
  }

  return slots
}


// The note a voice is on at `pos`, or null.  Binary search, which the
// non-overlapping layout above is what makes possible.
export function activeAt(slot, pos) {
  let lo = 0
  let hi = slot.length - 1

  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const ev  = slot[mid]
    if (pos < ev.t) hi = mid - 1
    else if (ev.end <= pos) lo = mid + 1
    else return ev
  }

  return null
}


// One voice, one sample.  `on` is what `activeAt` found, `hold` that voice's
// carried state, and `bps` how far a sample moves the glide along.
//
// Returns whether the voice is SOUNDING, which is what claims it from the pool
// -- a note that lost its chance roll holds the voice's lane at rest and does
// not claim it.
export function emit(out, v, s, on, hold, bps, rand) {
  // Onset-keyed rising edge: a voice's slots are non-overlapping with distinct
  // onsets, so `on.t` identifies the held note and survives an edit rebuilding
  // the slots (object identity would falsely retrigger).
  const trig = on && on.t !== hold.curT
  let sounding = false

  if (on) {
    if (trig) {                          // note start: arm any glide ramp
      if (0 < on.glide && 0 < hold.freq) {
        hold.gFrom = hold.freq
        hold.gTo   = on.freq
        hold.gTime = on.glide
        hold.gPos  = 0
      } else hold.gTime = 0
      hold.curT = on.t

      // Rolled HERE and nowhere else: once per onset, so the answer holds for
      // the note's whole length and a new pass over the same note asks again.
      // That is what makes a looping pattern vary.
      hold.live = 1 <= on.chance || rand.unit() < on.chance
      hold.rvel = on.range
        ? clamp01(on.vel + rand.bipolar() * on.range) : on.vel
    }

    if (0 < hold.gTime && hold.gPos < hold.gTime) {
      hold.freq  = hold.gFrom + (hold.gTo - hold.gFrom) * (hold.gPos / hold.gTime)
      hold.gPos += bps
    } else hold.freq = on.freq

    if (hold.live) {
      hold.vel  = hold.rvel
      hold.pres = on.pres
      sounding  = true
    }

  } else hold.curT = null                // gap: next hit re-arms glide

  // Drop the gate on the onset sample so adjacent notes retrigger the
  // downstream envelope (it attacks on a gate rising edge).  A note that lost
  // its roll never raises it at all.
  out[v][GATE][s] = on && hold.live && !trig ? 1 : 0
  out[v][FREQ][s] = hold.freq
  out[v][VEL][s]  = hold.vel
  out[v][PRES][s] = hold.pres

  return sounding
}


// --- steps ------------------------------------------------------------------
// A Beat Seq pattern is the other thing a lane can play: a row of steps, each
// with a velocity and a length, and no pitch at all -- what a drum wants off
// one is the trigger and how hard (see engine/note.js).
//
// The ONSET rule is what is worth sharing, and it is not obvious.  "A new step"
// cannot be `step != last`: a one-step pattern, a loop wrap and a bounce
// turnaround all re-enter the step they were already on, and each has to
// retrigger.  So the caller supplies a CYCLE as well -- a count that changes
// when the pattern comes round, whatever the step index does -- and the pair is
// what decides an onset.
//
// Where that count comes from is the caller's, because the two callers measure
// it differently: a Beat Seq reads its play head's UNWRAPPED position, and a
// Lanes lane counts the repetitions of the clip's region (see audio/BeatSeq.js,
// audio/Lanes.js).

// Samples the gate is forced low at each step onset, so two identical steps
// running together still read as two to a downstream envelope.
//
// ONE, which is what a Beat Seq has always used.  The first cut of this file
// invented 2 -- moving the component onto it would have changed the gate timing
// of every drum pattern in every project, silently (Joseph, 2026-09-20).
export const GAP = 1

// `cycle` starts at 0 and not -1, which is what Beat Seq's own reset uses: a
// pattern that begins on pass 0 of step 0 must still arm it.
export const newStep = () => ({step: -1, cycle: 0, gap: 0, vel: 0, len: 1})


// One sample of a step pattern.  `pos` is where it has reached IN STEPS and
// `cycle` which pass over it this is; `st` carries what the last sample left.
//
// Returns the GATE, 0 or 1, and leaves the velocity on `st.vel` -- the caller
// places both, because one writes into a scratch buffer it copies to the active
// voices and the other writes a voice's note lane directly.
//
// The gap is spent whether or not anything is playing, so a pattern that starts
// mid-step does not owe the silence later.
export function stepAt(seq, pos, cycle, st) {
  const steps = Math.max(1, seq?.steps | 0)
  const step  = Math.min(steps - 1, Math.floor(pos))

  if (step != st.step || cycle != st.cycle) {
    st.step  = step
    st.cycle = cycle
    st.gap   = GAP
    st.vel   = seq?.vels?.[step] || 0
    st.len   = seq?.lens?.[step] ?? 1
  }

  if (0 < st.gap) {
    st.gap--
    return 0
  }

  // Held for the step's length, so a short step ends before the next onset.
  // `pos - step` and not the fraction of `pos`: past the last step the index is
  // clamped and the two stop being the same number.
  return 0 < st.vel && pos - step < st.len ? 1 : 0
}
