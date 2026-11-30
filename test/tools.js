// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A view's own tools on the toolbar above it, and where a scrollbar's thumb is.
//
// Two things a build cannot catch.  The registry is provide/inject plumbing
// whose whole point is that neither end names the other, so what has to be
// checked is that a view's entries arrive, sit in a stated ORDER whatever order
// they were registered in, and go away when the view does -- a panel that
// switched components must not be left showing the last one's tools.
//
// The thumb is the other: which way the value axis runs is the half that is
// easy to get backwards.  The zoom it scrolls is ui/editor/Axis.js's (see
// test/axis.js).
//
//   node test/tools.js
import {makeTools, toolState} from '../src/ui/panelTools.js'
import {thumbOf} from '../src/ui/editor/ScrollBars.js'
import {check, done} from './lib/check.js'

// --- the registry -------------------------------------------------------------
{
  const bar = makeTools()

  check('an empty registry has no tools', bar.list.length == 0)

  // Registered out of order on purpose: which view mounts first is not
  // something a toolbar's layout should depend on
  bar.set('30:media', [{icon: 'folder-open'}])
  bar.set('20:curve', [{icon: 'plus-square-o'}, {sep: true}])

  check('a view\'s tools arrive', bar.list.length == 3)
  check('...ordered by the key, not by arrival',
    bar.list.map(t => t.icon ?? 'sep').join() == 'plus-square-o,sep,folder-open')

  // What a view does when its own state changes: it re-publishes, and that
  // REPLACES its group rather than adding to it
  bar.set('20:curve', [{icon: 'search-minus'}])
  check('re-publishing replaces that view\'s group',
    bar.list.map(t => t.icon).join() == 'search-minus,folder-open')

  bar.drop('20:curve')
  check('...and dropping it takes only that group',
    bar.list.length == 1 && bar.list[0].icon == 'folder-open')

  // A view with nothing to offer just now -- a Curve on a lane of a Lanes
  // stack -- publishes an empty list rather than not publishing
  bar.set('30:media', null)
  check('an empty group is not a hole', bar.list.length == 0)
}


// --- what a tool's state comes to --------------------------------------------
{
  let on = false
  const t = {on: () => on, off: false, value: () => 16}

  check('a function is read at render time', toolState(t, 'on') === false)
  on = true
  check('...so it follows the view', toolState(t, 'on') === true)
  check('a plain value is taken as it is', toolState(t, 'off') === false)
  check('...whatever the key', toolState(t, 'value') === 16)
  check('a missing key is undefined', toolState(t, 'nope') === undefined)
}


// --- the scrollbar's thumb ----------------------------------------------------
{
  const near = (a, b) => Math.abs(a - b) < 1e-9

  // The thumb: where the view sits in the content, and how much of it there is.
  // The value axis runs the other way -- v goes up, pixels go down -- which is
  // the half that is easy to get backwards.
  {
    const h = thumbOf(0, 1, 0, 0.25, 'h')
    check('a thumb at the start of the time axis',
      near(h.at, 0) && near(h.len, 0.25))

    check('...and at the end', near(thumbOf(0, 1, 0.75, 1, 'h').at, 0.75))

    // The TOP of the value range is the top of the bar
    check('the value thumb is at the top for the top of the range',
      near(thumbOf(0, 1, 0.75, 1, 'v').at, 0))
    check('...and at the bottom for the bottom',
      near(thumbOf(0, 1, 0, 0.25, 'v').at, 0.75))

    check('a thumb never vanishes', 0.06 <= thumbOf(0, 1, 0, 1e-9, 'h').len)
    check('...nor runs off the end of its bar',
      thumbOf(0, 1, 1 - 1e-9, 1, 'h').at + 0.06 <= 1 + 1e-9)
  }
}


done('tools')
