// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One axis of an editor's view: the piano roll's arithmetic, which every editor
// zooms, pans, fits and clamps by (see ui/editor/Axis.js).
//
//   node test/axis.js
import {Axis} from '../src/ui/editor/Axis.js'
import {check, done} from './lib/check.js'

const near = (a, b, tol = 1e-9) => Math.abs(a - b) < tol


console.log('what a zoom holds still')
{
  const a = new Axis(40, 2)            // 40px a beat, beat 2 at the edge
  const z = a.zoomAt(200, 1.5)
  check('the beat under the pointer stays under it',
    near(z.toUnit(200), a.toUnit(200)), `${a.toUnit(200)} ${z.toUnit(200)}`)
  check('...and the scale is the old one times the factor', near(z.scale, 60))

  const capped = a.zoomAt(200, 100, 6, 1000)
  check('the scale is held to its bounds', capped.scale == 1000)
  check('...and still holds the pointer', near(capped.toUnit(200), a.toUnit(200)))

  const mid = a.zoomBy(2, 400)
  check('a button zooms about the middle', near(mid.toUnit(200), a.toUnit(200)))
}


console.log('\npanning and mapping')
{
  const a = new Axis(10, 0)
  check('a pan moves the start the other way', a.panBy(50).start == -5)
  check('units and pixels are inverse', near(a.toUnit(a.toPx(3.7)), 3.7))
  check('the span is the box over the scale', a.span(300) == 30)
}


console.log('\nfit and clamp')
{
  // The roll's fit: the notes' span across the grid, a sliver either side
  const PAD = 1 / 32
  const f   = new Axis(1).fit(4, 12, 800, PAD)
  check('a fit shows the span with the pad either side',
    near(f.toPx(4), 800 * PAD) && near(f.toPx(12), 800 * (1 - PAD)))

  // The roll's clamp: at most twice the extent across, a sliver over the ends
  const room = {from: 0, to: 16, pad: PAD, least: Axis.least(800, 0, 16, PAD)}
  const out  = new Axis(1, -100).clamp(800, room)
  check('zoomed out past the room, the scale is floored', near(out.scale,
    room.least))
  const far = new Axis(100, 1000).clamp(800, room)
  const span = 8
  check('scrolled past the end, it stops a sliver over it',
    near(far.start, 16 - span + span * PAD))
  const back = new Axis(100, -50).clamp(800, room)
  check('...and before the start likewise', near(back.start, -span * PAD))

  // A folded roll: whole rows only
  const rows = new Axis(20, 3.4).clamp(100, {from: 0, to: 10, whole: true})
  check('whole units round the start', rows.start == 3)
  check('...and count only the whole units shown',
    new Axis(20, 9).clamp(110, {from: 0, to: 10, whole: true}).start == 5)
}


console.log('\na box resized')
{
  const a = new Axis(40, 2)
  const r = a.rescale(400, 600)
  check('the same content is on show, magnified', near(r.span(600), a.span(400)))
  check('...from the same near edge', r.start == 2)
  check('with no size before, nothing changes', a.rescale(0, 600) === a)
}


done('axis')
