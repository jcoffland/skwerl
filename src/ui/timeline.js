import {ticks, xOf, posOf, snapPos, clamp, fmtBar, fmtTime, secondsAt, spanOf,
  unitsPerBar} from '../engine/transport.js'
import {freeform} from './pointer.js'

export const LOOP_H = 9     // the loop strip, above the ticks (px)
const HANDLE  = 5           // grab radius of a loop end (px)
const TIP_PAD = 4           // hover readout box padding (px)

// Neither gesture is visible until you try it, so the ruler says what they are
export const TIP = 'Drag the top strip to mark a loop region, its ends to ' +
  'resize it, inside it to move it; drag below to move the play head, ' +
  'double-click to play from there.  Alt for no snap.'


// The song's timeline: bar ticks, the loop region, the play head's flag and a
// hover readout, drawn into a rect of whatever canvas the host has -- the
// transport bar's own (components/TimeRuler.vue), or the top of the Lanes'
// one, where the head and the cursor are the lanes' own lines carried up
// through it (ui/LaneView.vue).  Two canvases were two pixel grids, and the
// head across them never quite lined up (Joseph, 2026-09-30).  See
// engine/transport.js for the model, which is in the song's own unit
// throughout.
//
// It owns no state but a gesture in progress: the host sets what it shows
// before each use, and every gesture leaves through `emit(name, value)` --
// seek, loop, commit, play, hover -- so the host decides what they mean.
export class Timeline {
  constructor(emit) {
    this.emit  = emit
    this.drag  = null
    this.box   = {x: 0, y: 0, w: 0, h: 0}  // what it is drawn over, in CSS px
    this.span  = {x: 0, w: 0}              // ...and the axis across it
    this.view  = null                      // {timed, bpm, beats, start, end}
    this.loop  = {on: false, start: 0, end: 0}
    // What a seek or a loop edit lands on, in song units: absent is the bar,
    // which is all the transport itself has ever snapped to, and 0 is no snap
    // at all -- an editor with a snap toggle passes its own step or nothing.
    this.snap  = null
    this.strip = true                      // the loop strip along its top
  }


  // Where the ticks start, under the strip
  top()      {return this.box.y + (this.strip ? LOOP_H : 0)}
  inStrip(y) {return this.strip && y < this.box.y + LOOP_H}
  xAt(pos)   {return this.span.x + xOf(this.view, pos, this.span.w)}

  posAt(x) {
    const v = this.view
    return clamp(posOf(v, x - this.span.x, this.span.w), v.start, v.end)
  }


  // Alt drops the snap for the gesture, as it does everywhere (see
  // docs/Mouse_Input.md).  It was Shift, over a comment claiming the curve
  // editor did the same -- which it does not; it has no snap bypass at all.
  at(x, e) {return this.snapTo(this.posAt(x), e)}


  // Every edit this makes goes through here, so the modifier and the step are
  // answered in one place: an edge, a seek, and the region's own start when it
  // is dragged whole (see move).
  snapTo(pos, e) {
    const q = this.snap ?? unitsPerBar(this.view)
    return freeform(e) || !q ? pos : snapPos(this.view, pos, q)
  }


  // Which loop edit a press in the strip starts.  An end within reach is
  // grabbed, inside the region moves the whole thing, and anywhere else
  // starts a new one from that point.
  grab(x) {
    const {start, end} = this.loop
    // Whether looping is ON is not part of it: the strip draws a marked
    // region either way, and ends that are drawn have to be grabbable.  With
    // nothing marked the strip shows the whole song -- a band with no ends of
    // its own -- so a press there marks a region instead.
    if (end <= start) return {mode: 'loop-new'}

    if (Math.abs(x - this.xAt(start)) < HANDLE) return {mode: 'loop-start'}
    if (Math.abs(x - this.xAt(end))   < HANDLE) return {mode: 'loop-end'}

    if (this.xAt(start) < x && x < this.xAt(end))
      return {mode: 'loop-move', grab: this.posAt(x) - start}

    return {mode: 'loop-new'}
  }


  // What the pointer is over, said with the pointer: an end of a marked region
  // resizes it, inside one moves it, the rest of the strip marks a new one and
  // below it is a seek.  It is the only thing that says an end can be taken
  // hold of -- the strip draws the region as one block (see stripBar).
  cursorAt(x, y) {
    if (!this.inStrip(y)) return 'pointer'

    const {mode} = this.grab(x)

    return mode == 'loop-new' ? 'crosshair'
      : mode == 'loop-move' ? 'grab' : 'ew-resize'
  }


  // A press: the host captures the pointer, so the moves of the gesture come
  // here wherever they go
  down(x, y, e) {
    const at = this.at(x, e)

    if (this.inStrip(y)) {
      const g = this.grab(x)
      this.drag = {...g, from: at}
      if (g.mode == 'loop-new') this.emit('loop', {start: at, end: at})

    } else this.drag = {mode: 'seek'}

    this.move(x, y, e)
  }


  // Double-click plays from where it lands.  Not in the loop strip: a drag
  // there marks a region, so a double-click is the tail of one of those.
  double(x, y, e) {
    if (!this.inStrip(y)) this.emit('play', this.at(x, e))
  }


  // What the pointer says for where it now is, or null mid-gesture
  move(x, y, e) {
    const at = this.at(x, e)

    // The SNAPPED position -- where a seek would land, which is what the
    // marker and the readout are for.  `at` is that already and was computed
    // here anyway; the raw one said where the mouse was (Joseph, 2026-09-20).
    this.emit('hover', at)

    // Held for the whole drag: an edge dragged past the end of the ruler is
    // still an edge being dragged, and re-reading it there would swap the
    // pointer under the hand mid-gesture
    const d = this.drag
    if (!d) return this.cursorAt(x, y)

    const {start, end} = this.loop
    const span = end - start

    switch (d.mode) {
    case 'seek': this.emit('seek', at); break
    case 'loop-start': this.emit('loop', {start: Math.min(at, end), end}); break
    case 'loop-end': this.emit('loop', {start, end: Math.max(at, start)}); break
    case 'loop-move': {
      // The REGION lands on the grid, not the pointer: snapping where the
      // hand is and then taking off where it grabbed leaves the region an
      // arbitrary fraction of a step off it, which is why moving one used to
      // ignore the snap however hard it was set
      const s = Math.max(this.view.start,
        this.snapTo(this.posAt(x) - d.grab, e))
      this.emit('loop', {start: s, end: s + span})
      break
    }
    case 'loop-new':
      this.emit('loop',
        {start: Math.min(d.from, at), end: Math.max(d.from, at)})
    }

    return null
  }


  // A loop drag is one edit however many moves it took, so the host is told
  // once, at the end -- the moves themselves are live and leave no trace
  up() {
    if (this.drag && this.drag.mode != 'seek') this.emit('commit')
    this.drag = null
  }


  // The pointer gone, unless it is in the middle of something
  leave() {
    if (this.drag) return false
    this.emit('hover', null)
    return true
  }


  // --- drawing -------------------------------------------------------------
  // What stays put: the ruler itself, over the whole of its box.  Over the
  // margins either side of the axis too: they are an inset of the timeline,
  // not a gap in the ruler, and a head at either end reaches into them.
  // Clipped to the box: a bar that starts left of the view has its line and
  // its number there, which on a canvas of the ruler's own the edge cut off
  // and on the lanes' landed on the corner beside it (Joseph, 2026-09-30).
  paint(ctx) {
    const b   = this.box, s = this.span, v = this.view
    const top = this.top(), bot = b.y + b.h

    ctx.save()
    ctx.beginPath()
    ctx.rect(b.x, b.y, b.w, b.h)
    ctx.clip()

    ctx.fillStyle = '#1a1a1a'
    ctx.fillRect(b.x, top, b.w, bot - top)

    if (0 < spanOf(v)) {
      const {step, bars, beats} = ticks(v, s.w)
      const perBeat = (v.timed ? 60 / v.bpm : 1)
      const first   = Math.floor(v.start / (perBeat * v.beats))
      const last    = Math.ceil(v.end / (perBeat * v.beats))

      // Beat lines, then bar lines over them, then the labelled ones -- each
      // level only drawn while it is far enough apart to read
      ctx.lineWidth = 1

      if (beats) {
        ctx.strokeStyle = '#2a2a2a'
        ctx.beginPath()
        for (let k = first; k <= last; k++)
          for (let i = 1; i < v.beats; i++) {
            const x = Math.round(this.xAt((k * v.beats + i) * perBeat)) + 0.5
            ctx.moveTo(x, top)
            ctx.lineTo(x, bot)
          }
        ctx.stroke()
      }

      ctx.font      = '10px sans-serif'
      ctx.textAlign = 'left'

      for (let k = first; k <= last; k++) {
        const x     = Math.round(this.xAt(k * v.beats * perBeat)) + 0.5
        const major = !(k % step)
        if (!major && !bars) continue

        ctx.strokeStyle = major ? '#4a4a4a' : '#333'
        ctx.beginPath()
        ctx.moveTo(x, major ? top : bot - 5)
        ctx.lineTo(x, bot)
        ctx.stroke()

        if (major && 0 <= k) {
          ctx.fillStyle = '#999'
          ctx.fillText(`${k + 1}`, x + 3, top + 10)
        }
      }
    }

    if (this.strip) this.paintStrip(ctx)
    else this.paintBand(ctx, b.y, bot)

    ctx.restore()
  }


  // The loop strip.  Drawn as a track in its own right rather than as empty
  // space above the ticks: it is the only thing that says a region can be
  // dragged there, and with nothing marked there would otherwise be nothing
  // on it at all.
  paintStrip(ctx) {
    const b = this.box, s = this.span

    ctx.fillStyle = '#0d0d0d'
    ctx.fillRect(b.x, b.y, b.w, LOOP_H)
    ctx.strokeStyle = '#2e2e2e'
    ctx.beginPath()
    ctx.moveTo(b.x, b.y + LOOP_H - 0.5)
    ctx.lineTo(b.x + b.w, b.y + LOOP_H - 0.5)
    ctx.stroke()

    this.paintBand(ctx, b.y + LOOP_H, b.y + b.h)

    const {on, start, end} = this.loop

    // Looping with nothing marked wraps the whole song (see AudioProcessor),
    // so that is what the strip shows
    if (end <= start)
      return this.stripBar(ctx, s.x, s.x + s.w, on ? '#5a4a1e' : '#1b1b1b')

    this.stripBar(ctx, this.xAt(start), this.xAt(end), on ? '#ffcc33' : '#555')
  }


  stripBar(ctx, x0, x1, color) {
    ctx.fillStyle = color
    ctx.fillRect(x0, this.box.y + 1, Math.max(2, x1 - x0), LOOP_H - 2)
  }


  // The region tinted down the ruler, which is what shows the alignment when
  // lanes are stacked under it
  paintBand(ctx, top, bottom) {
    const {on, start, end} = this.loop
    if (!on || end <= start) return

    const x0 = this.xAt(start)
    ctx.fillStyle = 'rgba(255, 204, 51, 0.09)'
    ctx.fillRect(x0, top, this.xAt(end) - x0, bottom - top)
  }


  // A flag on the head at `x`, so it reads as the marker rather than a grid
  // line -- the line is the host's, since in the Lanes it runs on down through
  // every lane.  Handed back is the rect it covers.
  paintFlag(ctx, x) {
    const top = this.top()

    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.moveTo(x - 4, top)
    ctx.lineTo(x + 4, top)
    ctx.lineTo(x, top + 5)
    ctx.closePath()
    ctx.fill()

    return {x: x - 5, y: top, w: 10, h: 6}
  }


  // Bar and time at `pos`, the cursor at `x`, and whatever the host has under
  // it -- boxed so it stays legible over the ticks.  Handed back is its rect.
  paintReadout(ctx, x, pos, label) {
    const b    = this.box, y = this.top(), v = this.view
    const text = `${fmtBar(v, pos)}  ${fmtTime(secondsAt(v, pos))}` +
      (label ? `  ${label}` : '')

    ctx.font  = '10px sans-serif'
    const w   = ctx.measureText(text).width + TIP_PAD * 2
    const at  = clamp(x + 6, b.x, b.x + b.w - w)

    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)'
    ctx.fillRect(at, y + 1, w, 13)
    ctx.fillStyle = '#ddd'
    ctx.textAlign = 'left'
    ctx.fillText(text, at + TIP_PAD, y + 11)

    return {x: at - 1, y, w: w + 2, h: 15}
  }
}
