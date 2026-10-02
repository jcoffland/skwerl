import {slotsFor, activeAt, emit, newHold} from '../../algo/noteSched.js'
import {ACTIVE}          from '../VoicePool.js'
import Audition          from '../Audition.js'
import {EPS_T, ClipKind} from './ClipKind.js'


// A voice with nothing on it this sample.  Every lane of a note port has to be
// written every sample: a buffer is reused block to block, so a lane left alone
// holds whatever it last held (see engine/note.js).
const rest = (out, v, s) => {
  for (let l = 0; l < out[v].length; l++) out[v][l][s] = 0
}

// A note pattern: what a Piano Roll holds -- {t, dur} in beats, note 0-127,
// vel/pres, glide, chance and range.  The roll's whole expression set, because
// it is data and a schedule, and a format that starts lossy cannot be widened
// later without a conversion.
//
// It answers no `valueAt`: a note is an EVENT and not a value at a phase, so
// what a lane does with these is schedule them onto voices (see audio/Lanes.js).
//
// What plays is its LOOP, `play: {from, bars}`, exactly as a sample document's
// is: `from` in the content's own units -- beats, where the notes are -- and
// the loop's length in bars, the one number the lane repeats at.  Notes outside
// it stay in the pattern and are not heard.  So a note clip has no window of
// its own either, and setting the loop in the roll IS setting how often the
// lane repeats (see SampleKind.contentBars, docs/Sample_Clips.md).
export class NoteKind extends ClipKind {
  static kind  = 'note'
  static key   = 'notes'
  static out   = 'note'
  static media = 'midi'
  static label = 'Notes'

  static blank({bars = 1} = {}) {return {notes: [], play: {from: 0, bars}}}

  static barsOf(p) {return 0 < p?.play?.bars ? p.play.bars : 1}

  // A `bars` left on an older clip is ignored rather than read, as a sample's is
  static contentBars(clip) {return 0 < clip?.play?.bars ? clip.play.bars : 0}


  // The loop in BEATS: where it starts and how long it is.  A clip whose
  // pattern has no loop yet plays as much as it covers.
  static loop(clip, beats = 4) {
    const bars = NoteKind.contentBars(clip) || (0 < clip?.len ? clip.len : 1)

    return {from: clip?.play?.from ?? 0, len: bars * beats}
  }


  // The notes laid onto voices, so no voice ever holds two at once.  Once per
  // edit, because the assignment is the expensive half (see algo/noteSched.js).
  //
  // Laid out from the loop's start, so a position is how far into the loop it
  // is and the wrap the voices are scored against is the loop's.  A note that
  // ends before the loop starts is not in it.
  static prepare(clip, {nv, beats}) {
    const {from, len} = NoteKind.loop(clip, beats)
    const notes = (clip.notes ?? []).filter(n => from < n.t + n.dur)
      .map(n => ({...n, t: n.t - from}))

    return {slots: slotsFor(notes, len, nv), len}
  }


  // `at` is how far into the loop this sample is, as 0..1 of it.  Each voice
  // reads its own slot list; a note that lost its chance roll holds the lane at
  // rest and claims nothing.
  static play(e, at, out, s, st, c) {
    const pos = at * (e.prep?.len ?? 0)

    for (let v = 0; v < st.n; v++) {
      const slot = e.prep?.slots?.[v]
      const on   = slot ? activeAt(slot, pos) : null

      if (emit(out, v, s, on, st.hold[v], c.bps[s], c.rand)) st.playing[v] = true
    }
  }


  // The NOTE PORT, which a sequence shares (see SeqKind.port): the lane's own
  // voices and what each is holding, carried across an edit.  Built fresh, a
  // note mid-way through read as a new one the next sample -- so every edit
  // anywhere in the stack, every frame of a drag, retriggered every note
  // sounding on every lane: a buzz at the rate the pointer moved (Joseph,
  // 2026-09-24).  `emit` knows the held note by its onset, which is what lets
  // it survive the notes being laid out again (see noteSched.emit).
  //
  // Both halves are held per LANE rather than per clip: a glide and a step
  // onset run across a clip boundary exactly as they run across a repeat.
  static lane({nv}, was) {
    return {
      nv,
      hold: was?.hold.length == nv ? was.hold
        : Array.from({length: nv}, newHold),
      pass:     was?.pass ?? -1,    // a sequence's, see SeqKind.play
      playing:  [],
      audition: was?.audition ?? new Audition,
    }
  }

  static rest(out, s, st) {
    for (let v = 0; v < st.n; v++) rest(out, v, s)
  }

  // A lane with no pool of voices yet is not played at all
  static begin(out, st, c) {
    if (!c.pool) return false

    st.n = Math.min(st.nv, out.length)
    st.playing.length = 0
  }

  // What was auditioned from the editor, then every voice that sounded
  // claimed, so the pool cannot retire one mid-note.  What happens AFTER the
  // note is the pool's: it holds a voice through ACTIVE -> GRACE -> IDLE for
  // as long as anything downstream keeps it live (see
  // audio/PianoRoll.updateVoices, which learnt this the hard way).
  static end(out, st, c) {
    st.audition.write(out, c.pool.voices, st.n, st.playing)

    for (let v = 0; v < st.n; v++)
      if (st.playing[v]) {
        c.pool.voices[v].state = ACTIVE
        c.pool.voices[v].live  = true
      }
  }


  // The repeats laid out as notes, over the same walk a curve's chop takes.
  // The walk is in bars and the notes in beats, hence `beats`.
  static chop(clip, {list, beats = 4}) {
    const notes = clip.notes || []
    if (!notes.length) return null

    const {from} = NoteKind.loop(clip, beats)
    const out    = []

    for (const {phase, room, t0} of list)
      for (const n of notes) {
        const at = n.t - from - phase * beats
        if (at < -EPS_T || room * beats <= at) continue

        out.push({...n, t: t0 * clip.len * beats + at})
      }

    const next = {...clip, notes: out, play: {from: 0, bars: clip.len}}
    delete next.off

    return next
  }
}
