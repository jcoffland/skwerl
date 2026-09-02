// A view's own tools on the toolbar above it, and the arithmetic behind the
// curve editor's zoom.
//
// Two things a build cannot catch.  The registry is provide/inject plumbing
// whose whole point is that neither end names the other, so what has to be
// checked is that a view's entries arrive, sit in a stated ORDER whatever order
// they were registered in, and go away when the view does -- a panel that
// switched components must not be left showing the last one's tools.
//
// The zoom is the other: a window over a content box that GROWS when a Bezier
// handle leaves the shape's own 0..1, which is what gives a handle dragged off
// the plot somewhere to be reached (see ui/CurveEditor.vue).
//
//   node test/tools.js
import {makeTools, toolState} from '../src/ui/panelTools.js'
import {zAxis, thumbOf}       from '../src/ui/curveZoom.js'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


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

  // A view with nothing to offer just now -- a Curve on a lane of an Automation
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


// --- the zoom window over a content box ---------------------------------------
// The editor's real arithmetic, imported: `zAxis` scales a span about an anchor
// and keeps it inside the content, `thumbOf` says where the scrollbar's thumb
// goes.
{
  const near = (a, b) => Math.abs(a - b) < 1e-9

  // Zooming in about the middle of the whole range
  {
    const [a, b] = zAxis(0, 1, 0, 1, 0.5, 0.5)
    check('a zoom about the centre keeps it centred',
      near(a, 0.25) && near(b, 0.75), `${a} .. ${b}`)
  }

  // ...and about the pointer: what is under it stays under it
  {
    const [a, b] = zAxis(0, 1, 0, 1, 0.25, 0.5)
    check('a zoom holds the anchor where it was',
      near(a + 0.25 * (b - a), 0.25), `${a} .. ${b}`)
  }

  // At the edge the window cannot leave the content, so the anchor slides
  {
    const [a, b] = zAxis(0, 1, 0, 1, 0, 0.5)
    check('...and stays inside the content at the edge',
      near(a, 0) && near(b, 0.5), `${a} .. ${b}`)
  }

  check('zooming out is capped at the whole content',
    zAxis(0, 1, 0.25, 0.75, 0.5, 4).join() == '0,1')

  const deep = zAxis(0, 1, 0.4, 0.6, 0.5, 1e-6)
  check('...and in at a hundredth of it', near(deep[1] - deep[0], 0.01),
    `${deep[1] - deep[0]}`)

  // The content GROWS with a handle dragged outside the shape's own 0..1, which
  // is what gives one off the plot somewhere to be reached
  {
    const [a, b] = zAxis(-0.5, 1, 0, 1, 0.5, 4)
    check('a grown content is what a zoom-out fits',
      near(a, -0.5) && near(b, 1), `${a} .. ${b}`)

    const [c, d] = zAxis(-0.5, 1, 0, 0.5, 0, 1)
    check('...and a window in it stays inside it', -0.5 <= c && d <= 1)

    // A deep zoom's floor is a hundredth of the CONTENT, not of 0..1: the
    // alternative is a floor that changes as a handle moves
    const [e, f] = zAxis(-0.5, 1, 0, 1, 0.5, 1e-6)
    check('...and the floor follows it', near(f - e, 0.015), `${f - e}`)
  }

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


console.log(failed ? `\n${failed} check(s) failed` : '\ntools ok')
process.exit(failed ? 1 : 0)
