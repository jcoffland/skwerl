// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a subscription has to do beyond being made once (see ui/portSub.js).
//
// The two things every hand-rolled one got wrong: it has to FOLLOW its subject
// when the index moves, and it has to be GIVEN UP when the view goes.  The
// second is the one that bites hardest -- AudioEngine refcounts by listener
// count and sends its SUB only when that count is zero, so a leaked listener
// stops the NEXT subscriber from ever being fed.
//
//   node test/portsub.js
//
// Run test/build.sh first.
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {PortSub} = await import(join(WORK, 'ui/portSub.js'))

// Records what reached the engine, in order
const fake = () => {
  const log = []
  const on = name => (index, cb) => log.push(`${name} ${index}`)

  return {log, engine: {
    subscribe: on('sub'), unsubscribe: on('unsub'),
    addMsgListener: on('add'), removeMsgListener: on('rm'),
  }}
}

const at = (engine, live, opts = {}) =>
  new PortSub(() => engine, {live, ...opts})


console.log('a subject with an index is subscribed')
{
  const {log, engine} = fake()
  const sub = at(engine, true)

  sub.update([{key: 'value', index: 7}])
  same('the refcounted pair, since the worker must publish', log, ['sub 7'])
}


console.log('\nand one without is not')
{
  // Keyed by `undefined` a mailbox is re-armed as index 0 on the next rebuild,
  // so a port the audio thread never registered must not reach the engine at
  // all (see AudioEngine.addMsgListener)
  const {log, engine} = fake()
  const sub = at(engine, true)

  sub.update([{key: 'a', index: undefined}, {key: 'b', index: 0},
    {key: 'c', index: 1.5}, {key: 'd', index: -3}])

  same('nothing that is not an index gets through', log, [])
  same('  and nothing is being held',       sub.subs.map(s => s.index), [])
}


console.log('\nthe subscription follows its subject')
{
  const {log, engine} = fake()
  const sub = at(engine, true)

  sub.update([{key: 'value', index: 7}])
  log.length = 0

  // A load reallocates indices; a face element re-pointed at another leaf
  // changes which one its port means
  sub.update([{key: 'value', index: 9}])
  same('the old one is given up, the new one taken', log,
    ['unsub 7', 'sub 9'])
}


console.log('\n...and only what moved')
{
  const {log, engine} = fake()
  const sub = at(engine, true)

  sub.update([{key: 'a', index: 4}, {key: 'b', index: 5}])
  log.length = 0

  sub.update([{key: 'a', index: 4}, {key: 'b', index: 6}])
  same('an unchanged subject is left alone', log, ['unsub 5', 'sub 6'])

  // Not merely tidiness: unsubscribing deletes the mailbox, and with it the
  // cached message a late listener would have been replayed
  log.length = 0
  sub.update([{key: 'a', index: 4}, {key: 'b', index: 6}])
  same('and running again changes nothing',  log, [])
}


console.log('\nstopping gives up everything')
{
  const {log, engine} = fake()
  const sub = at(engine, true)

  sub.update([{key: 'a', index: 4}, {key: 'b', index: 5}])
  log.length = 0

  sub.stop()
  same('both are released',              log, ['unsub 4', 'unsub 5'])
  same('  and nothing is left held',     sub.subs, [])

  log.length = 0
  sub.stop()
  same('stopping twice is a no-op',      log, [])
}


console.log('\nthe plain pair for a payload a component is already sending')
{
  const {log, engine} = fake()
  const sub = at(engine, false)

  sub.update([{key: 'wave', index: 3}])
  sub.update([{key: 'wave', index: 4}])
  same('listened to without arming the worker', log, ['add 3', 'rm 3', 'add 4'])
}


console.log('\na message arrives under the key it was asked for')
{
  const heard = []
  const log = []
  const engine = {
    subscribe: (index, cb) => log.push({index, cb}),
    unsubscribe: () => {},
  }
  const sub = at(engine, true,
    {message: (key, msg) => heard.push(`${key}=${msg.data}`)})

  sub.update([{key: 'x', index: 2}, {key: 'y', index: 3}])
  for (const {index, cb} of log) cb({data: index * 10})

  same('each subject hears its own', heard, ['x=20', 'y=30'])
}


// An engine that is not up yet: a view can mount before it is
console.log('\nno engine yet')
{
  const sub = new PortSub(() => undefined, {live: true})
  let threw = null
  try {
    sub.update([{key: 'a', index: 4}])
    sub.stop()
  } catch (e) {threw = e}

  check('nothing throws', !threw, threw?.message ?? '')
}


console.log('\na subject given up says so')
{
  // A view forgets what it was showing for a port whose index moved: the old
  // reading belonged to a different port (see liveInputs, BaseCtrl)
  const {log, engine} = fake()
  const dropped = []
  const sub = at(engine, true, {drop: key => dropped.push(key)})

  sub.update([{key: 'a', index: 4}, {key: 'b', index: 5}])
  sub.update([{key: 'a', index: 4}, {key: 'b', index: 6}])
  same('only the one that moved is forgotten', dropped, ['b'])

  sub.stop()
  same('and everything is on the way out',     dropped, ['b', 'a', 'b'])
}


done('portsub')
