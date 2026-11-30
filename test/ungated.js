// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A player with no gate wired, one rule for all of them (Joseph, 2026-09-27):
// loop and bounce run locked to the song, and trigger and one-shot wait for a
// gate.  Beat Seq, the Piano Roll and Lanes always did; Curve and the Sampler
// used the voice's own gate instead, and no longer do.
//
//   node test/ungated.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, makeCtx, sampleWindow, WORK} from './lib/harness.js'
import {driver} from './lib/driver.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: Curve} = await import(join(WORK, 'audio/Curve.js'))

const RATE  = 48000
const BLOCK = 128

const mk     = () => new Float32Array(BLOCK)
const signal = (v, wired = true) => Object.assign(
  [Float32Array.from(new Array(BLOCK).fill(v))], {connected: wired})


console.log('curve')
{
  // A ramp over a tenth of a second, on a voice that is sounding throughout
  const curve = play => {
    const ctx = makeCtx(RATE, 1)
    ctx.voices    = [{active: true, on: true}]
    ctx.lastVoice = 0
    ctx.bps.fill(120 / (60 * RATE))
    ctx.bpm.fill(120)

    const comp = new Curve(ctx)
    comp.onEdit({data: {frames: [{kind: 'spline',
      points: [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]}]}})

    const inputs = {timebase: 'Sec', play, gate: signal(0, false),
      mute: signal(0, false), phase: signal(0, false), rate: signal(0.1),
      audio: Object.assign([[mk(), mk()]], {connected: false}),
      bipolar: Object.assign(Float32Array.from([0]), {connected: false})}
    const outputs = {audio: [[mk(), mk()]], env: [mk()]}

    const env = []
    for (let b = 0; b < 30; b++) {
      comp.process(inputs, outputs, ctx)
      env.push(...outputs.env[0])
      ctx.time += BLOCK / RATE
    }

    return env
  }

  check('ungated, trigger waits for a gate', curve('trigger').every(v => v == 0))
  check('...and one-shot too', curve('one-shot').every(v => v == 0))
  check('ungated, a loop runs', 0.5 < Math.max(...curve('loop')))
}


console.log('\nsampler')
{
  const N    = 4800
  const tone = Float32Array.from({length: N}, (_, i) => Math.sin(i / 7))

  // Played from song frame `from`, with no note wired
  const sampler = async (play, from = 0) => {
    const d = await driver('Sampler', {speed: 1, start: 0, end: 1,
      mode: 'repitch', play}, {rate: RATE})
    d.comp.onEdit({data: {_window: sampleWindow([tone, tone])}})

    return d.run(20, () => 0, b => {
      d.ctx.frame    = b * BLOCK
      d.ctx.songTime = (from + b * BLOCK) / RATE
    })[0]
  }

  const quiet = out => out.every(v => v == 0)

  check('ungated, trigger waits for a note', quiet(await sampler('trigger')))
  check('...and one-shot too', quiet(await sampler('one-shot')))

  // Locked to the SONG: started a block in, it is where one started at zero
  // has got to by then -- not at the top of the sample
  const whole = await sampler('loop')
  const later = await sampler('loop', BLOCK)
  check('ungated, a loop runs', !quiet(whole))
  check('...locked to the song, not to when it started',
    later.slice(0, 10 * BLOCK).every((v, i) => Math.abs(v - whole[i + BLOCK]) < 1e-6))
}


done('ungated')
