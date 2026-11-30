// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Block Delay: a cut in a feedback loop that the PATCH makes, instead of one
// the plan compiler's walk makes wherever it happens to come back on itself.
//
// The oracle is a counter.  A loop of `+ 1` through a delay adds one per round
// trip, so the output after N blocks IS the number of round trips -- which
// reads the delay in blocks directly, with none of the ambiguity a periodic
// signal has (cross-correlating a sine gives the lag modulo its period, which
// is how a one-block delay can look like none at all).
//
//   node test/blockdelay.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, Engine} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})
const eq  = (name, got, want) =>
  check(name, got === want, got === want ? `${got}` : `${want} -> ${got}`)

const BLOCKS = 12

// `one` is a Constant of 1; `m` adds it to whatever comes back around.
async function loop(comps, cons) {
  const e = new Engine()
  await e.load({
    components: {
      one: {type: 'Constant', x: 0, y: 0, inputs: {value: {value: 1}}},
      m:   {type: 'Math', x: 2, y: 0, inputs: {op: {value: '+'}}},
      out: {type: 'AudioOut', x: 8, y: 0},
      ...comps,
    },
    connections: [con('one', 'value', 'm', 'x'), ...cons],
  })

  const buf = e.run(BLOCKS)[0]
  return {e, count: buf[buf.length - 1]}
}

const ids = e => e.graph.bufEngine.planIds()


console.log('a loop cut by a Block Delay')
{
  // m -> bd -> m, and the sink reads m.  One trip a block, so the count is the
  // block number.
  const {e, count} = await loop(
    {bd: {type: 'BlockDelay', x: 4, y: 0}},
    [con('m', 'signal', 'bd', 'signal'), con('bd', 'signal', 'm', 'y'),
      con('m', 'signal', 'out', 'audio')])

  eq('one block a round trip', count, BLOCKS)
  check('...and the delay is at the front of the plan',
    ids(e).indexOf('bd') < ids(e).indexOf('m'),
    ids(e).join(' '))

  // Nothing had to be broken implicitly: the patch said where the cut goes
  eq('no implicit break is left', e.graph.bufEngine.implicitBreaks().length, 0)
}


console.log('\n...with the loop reaching the sink only THROUGH it')
{
  // `m` is upstream of the delay and downstream of nothing else, so the walk
  // from the sink reaches it only by way of the delay's own dependencies.  If
  // those were skipped rather than deferred, m would never be compiled and the
  // count would sit at zero.
  const {e, count} = await loop(
    {bd: {type: 'BlockDelay', x: 4, y: 0}},
    [con('m', 'signal', 'bd', 'signal'), con('bd', 'signal', 'm', 'y'),
      con('bd', 'signal', 'out', 'audio')])

  check('the producer behind the delay is compiled', ids(e).includes('m'),
    ids(e).join(' '))
  // The sink reads the delay, so it sees the count one trip behind
  eq('...and still counts', count, BLOCKS - 1)
}


console.log('\ntwo in series')
{
  // Each one copies before the next overwrites, so the loop is two blocks long
  // and the count advances half as fast.
  const {count} = await loop(
    {bd1: {type: 'BlockDelay', x: 4, y: 0},
      bd2: {type: 'BlockDelay', x: 6, y: 0}},
    [con('m', 'signal', 'bd1', 'signal'), con('bd1', 'signal', 'bd2', 'signal'),
      con('bd2', 'signal', 'm', 'y'), con('m', 'signal', 'out', 'audio')])

  eq('two blocks a round trip', count, BLOCKS / 2)
}


console.log('\nthe same loop with nothing declaring the cut')
{
  // Still compiles -- it has to, or a patch with a loop in it would not run at
  // all -- but the edge that pays for it is the walk's choice, and that is what
  // implicitBreaks() is for.
  const {e, count} = await loop(
    {g: {type: 'Math', x: 4, y: 0, inputs: {op: {value: '+'}}}},
    [con('m', 'signal', 'g', 'x'), con('g', 'signal', 'm', 'y'),
      con('m', 'signal', 'out', 'audio')])

  const breaks = e.graph.bufEngine.implicitBreaks()
  eq('the loop still runs', count, BLOCKS)
  eq('one implicit break is reported', breaks.length, 1)
  check('...naming the wire it falls on',
    !!breaks[0] && !!breaks[0].srcId && !!breaks[0].dstId && !!breaks[0].port,
    JSON.stringify(breaks[0]))
}


console.log('\nswitched off it is a wire')
{
  // Same loop, same delay, disabled.  Everything special about it goes: the
  // signal bypasses through, the compiler stops cutting there, and the loop is
  // broken wherever the walk comes back on itself -- which is reported, because
  // now nothing in the loop says where the cut belongs.
  const {e, count} = await loop(
    {bd: {type: 'BlockDelay', x: 4, y: 0, disabled: true}},
    [con('m', 'signal', 'bd', 'signal'), con('bd', 'signal', 'm', 'y'),
      con('m', 'signal', 'out', 'audio')])

  eq('the loop still counts', count, BLOCKS)
  check('...but the delay is no longer at the front',
    0 < ids(e).indexOf('bd'), ids(e).join(' '))
  eq('...and the cut is implicit again',
    e.graph.bufEngine.implicitBreaks().length, 1)
}


console.log('\na diamond is not a loop')
{
  // Two paths onto one component: the second reaches a component the walk has
  // already FINISHED, which costs nothing.  Reporting those as breaks would
  // flag most of a wide graph (the bug this check exists to stop).
  const e = new Engine()
  await e.load({
    components: {
      one: {type: 'Constant', x: 0, y: 0, inputs: {value: {value: 1}}},
      a:   {type: 'Math', x: 2, y: 0, inputs: {op: {value: 'x'}}},
      b:   {type: 'Math', x: 4, y: 0, inputs: {op: {value: '+'}}},
      out: {type: 'AudioOut', x: 8, y: 0},
    },
    connections: [
      con('one', 'value', 'a', 'x'), con('one', 'value', 'a', 'y'),
      con('a', 'signal', 'b', 'x'),  con('one', 'value', 'b', 'y'),
      con('b', 'signal', 'out', 'audio'),
    ],
  })

  e.run(2)
  eq('a cross edge is not a break',
    e.graph.bufEngine.implicitBreaks().length, 0)
}


done('blockdelay')
