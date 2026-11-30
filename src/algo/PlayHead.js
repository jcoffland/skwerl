// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a bounded thing is being played from, shared by everything that plays
// a pattern: Beat Seq, Piano Roll, Curve and the Sampler.  A rising gate edge
// starts it; the play mode says what happens after:
//
//   trigger    runs to the end, whatever the gate does after the edge
//   one-shot   runs to the end, or stops on the falling edge
//   loop       wraps until the falling edge
//   bounce     runs forward then backward until the falling edge
//
// Position is closed-form off an origin rather than integrated, so an ungated
// loop stays locked to the song: with `now` an absolute beat and origin 0,
// every pattern puts its start on the transport's beat 0, whatever its length
// and whenever it was added.  Changing the rate re-anchors the origin, which
// keeps the head still across the change -- exact while the rate holds, and
// identical to integrating once it is modulated.
//
// Units are the caller's throughout: `now` in beats or seconds, `rate` in span
// units per unit of `now`, `span` the length of the thing being played.

export const PLAY_MODES = ['trigger', 'one-shot', 'loop', 'bounce']

// The mode select every player shares
export const playInput = value =>
  ({type: 'enum', default: value, choices: PLAY_MODES})

// ...and the glyph each mode wears where that select is down to its icons (see
// components/Select.vue).  Here rather than in any one player, since Beat Seq,
// Curve, the Sampler and the Piano Roll all offer these same four.
export const PLAY_ICONS = {
  'trigger':  'play',                // fire and forget
  'one-shot': 'long-arrow-right',    // ...to the end, or the gate says stop
  'loop':     'repeat',
  'bounce':   'exchange',            // there and back
}

// Modes that have an end to reach, and so hold a voice live until they do
export const runsOnce = mode => mode == 'trigger' || mode == 'one-shot'

const mod = (x, n) => {const r = x % n; return r < 0 ? r + n : r}


export default class PlayHead {
  constructor() {this.reset()}


  reset() {
    this.origin  = 0
    this.now     = 0       // last `now` seen, so a rate change re-anchors there
    this.e       = 0       // elapsed distance; `pos` is this folded into span
    this.pos     = 0
    this.span    = 0       // last span seen, so a resize re-anchors too
    this.mode    = ''      // last play mode seen, so a change of fold re-anchors
    this.dir     = 1       // which way bounce is currently going
    this.rev     = false   // started against a negative rate: runs end -> start
    this.rate    = 0
    this.playing = false
    this.level   = 0       // last gate level, for edge detection
    this.turned  = false   // the last `at` ended a pass; see below
  }


  // One sample of a player: the gate, then the head moved to `now`.  A gate's
  // rising edge starts it -- `gate` null where none is wired -- and ungated, the
  // looping modes run from the clock's zero, locked to the song, while trigger
  // and one-shot have nothing to start them and sit idle (Joseph, 2026-09-27).
  // Every player normals its gate this way, which is why it is here and not in
  // each of them.  True where a run STARTED, for a player that begins each
  // one clean (see Sampler.newRun).
  step(gate, mode, now, rate, span) {
    let began = false

    if (gate != null) {
      began = this.level <= 0 && 0 < gate
      this.gate(gate, mode, now, rate)
    } else if (mode == 'loop' || mode == 'bounce') {
      began = !this.playing
      this.run(0, rate, now)
    } else this.playing = false

    this.at(now, rate, span, mode)
    return began
  }


  // `now` and `rate` are only read on a rising edge, so a caller with nothing
  // to start (a voice going inactive, say) can leave them out.
  gate(level, mode, now, rate) {
    if (0 < level) {
      if (this.level <= 0) this.start(now, rate)
    } else if (0 < this.level && mode != 'trigger') this.playing = false

    this.level = level
  }


  // Begin measuring from `origin`.  It is `now` for a gated start; a free run
  // passes the song's own start instead, which is what locks it to the grid.
  begin(origin, rate, now = origin) {
    this.origin  = origin
    this.now     = now
    this.e       = (now - origin) * rate
    this.pos     = 0
    this.rate    = rate
    this.span    = 0
    this.rev     = rate < 0
    this.dir     = this.rev ? -1 : 1
    this.playing = true
    this.turned  = false
  }


  start(now, rate) {this.begin(now, rate)}


  // Free-run, for an ungated loop or bounce.  Nothing gates it, so it counts as
  // held on: a mode that normals its gate high instead (Curve's Hz base) must
  // not read a rising edge off it and start the head over.
  run(origin, rate, now) {
    if (!this.playing) this.begin(origin, rate, now)
    this.level = 1
  }


  // The clock itself has been swapped for another -- Curve's time base moving
  // between beats and seconds, or a phase input being wired up.  An origin in
  // the old clock's units says nothing about where the head is in the new
  // one's, so it is worked out afresh from the position, which is what carries
  // over.  Song-lock goes the way it does on a rate change: a head that has
  // been re-anchored measures from where it was, not from beat 0.
  rebase(now, rate, span, mode) {
    if (!this.playing || !rate) return
    this.e      = this.at0(span, mode)
    this.now    = now
    this.origin = now - this.e / rate
    this.rate   = rate
  }


  at(now, rate, span, mode) {
    this.turned = false
    if (!this.playing || span <= 0) return this.pos

    // Re-anchor at the last position, not this one: the head has to carry on
    // from where it is, not stall for the sample the rate changed on.  Elapsed
    // is what carries over, so the pass count survives a rate change.
    if (rate != this.rate) {
      if (rate) this.origin = this.now - this.e / rate
      this.rate = rate
    }

    // A change of mode is a change of fold: the same elapsed distance is a
    // different place under it, so the elapsed is what gives instead.  Bounce
    // on its way back is two-legged, hence at0 rather than the position.
    if (mode != this.mode) {
      if (rate && this.mode) this.origin = this.now - this.at0(span, mode) / rate
      this.mode = mode
    }

    // A resize keeps the head where it is instead, so dragging a loop marker
    // plays on to its new end rather than jumping somewhere else
    if (span != this.span) {
      if (rate && this.span) this.origin = this.now - this.at0(span, mode) / rate
      this.span = span
    }

    this.now = now
    if (!rate) return this.pos
    this.e = (now - this.origin) * rate

    const was = this.pos
    const dir = this.dir

    this.pos = this.fold(this.e, span, mode)

    // A pass just ended: a loop came round to the top, or a bounce turned.  Read
    // by a player that starts each pass clean rather than carrying state over
    // one -- the Sampler's grain cloud, which cannot straddle two of them.
    //
    // Off the position and not off a pass count, because the position is the one
    // thing every re-anchor above is written to keep continuous: a rate, mode or
    // span change then reads as no turn at all, which is what it is.
    this.turned = mode == 'bounce' ? this.dir != dir
      : mode == 'loop' && (0 < rate ? this.pos < was : was < this.pos)

    return this.pos
  }


  // The elapsed distance that would put the head back where it is, in a span
  // of `span`.  Bounce and a reversed run are two-legged, so which leg it is
  // on decides.
  at0(span, mode) {
    if (mode == 'bounce' && this.dir < 0) return 2 * span - this.pos
    return this.rev ? this.pos - span : this.pos
  }


  // Elapsed distance folded into [0, span] as the play mode requires
  fold(e, span, mode) {
    if (mode == 'loop') return mod(e, span)

    if (mode == 'bounce') {
      const p  = mod(e, 2 * span)
      this.dir = p < span ? 1 : -1
      return p < span ? p : 2 * span - p
    }

    // trigger / one-shot: once through, from whichever end the rate leaves
    const d = this.rev ? span + e : e
    if (this.rev ? d <= 0 : span <= d) this.playing = false

    return d < 0 ? 0 : span < d ? span : d
  }
}


// The clock a player reads its head against, where a PHASE is wired: a
// per-beat ramp with no absolute position, so its beats are counted up from
// its deltas -- a wrap either way being one beat, and a ramp running backwards
// running the head backwards.  Unwired it is `beat`, the song's own count,
// which is what an ungated loop locks to.  The Piano Roll, Beat Seq, Lanes
// and Curve each had a copy of this (see docs/Clip_Kinds.md, DSP).
export class PlayClock {
  constructor() {this.reset()}

  reset() {
    this.clock = 0       // beats counted from the wired phase
    this.prev  = 0       // ...and its last value, for the delta
  }

  now(phase, beat) {
    if (phase === undefined) return beat

    let d = phase - this.prev
    if (d < -0.5) d += 1
    else if (0.5 < d) d -= 1
    this.prev = phase

    return this.clock += d
  }
}
