// Echo: Delay's DSP with times taken from the tempo instead of seconds.  The
// component is driven directly so an impulse can be a single sample and the
// echo's arrival read off the output.
//
//   test/build.sh && node test/echo.js
import {driver}         from './driver.js'
import {peak, finite}   from './measure.js'

// algo/util.js and algo/LUT.js import each other, and entering through LUT --
// which audio/Delay.js does, by way of MultiDelay -- is the order that leaves
// util's dbLUT reaching a class that has not been initialized.  The registry
// never hits it, loading audio/*.js alphabetically, so it only shows up in a
// test that imports one component first.  Enter through util instead.
await import('./.work/algo/util.js')

const BLOCK = 128
const RATE  = 48000

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(48)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// driver's ctx carries no transport, so the tempo is put there by hand
async function echoDriver(values, bpm = 120) {
  const d = await driver('Echo', values)
  d.ctx.bpm = new Float32Array(BLOCK).fill(bpm)
  d.bpm = bpm => d.ctx.bpm.fill(bpm)
  return d
}


const impulse = (ch, s, b) => (!b && !s) ? 1 : 0

// Where the echo lands: the loudest sample past the first millisecond
function tap(buf, from = 48) {
  let at = from, top = 0

  for (let i = from; i < buf.length; i++)
    if (top < Math.abs(buf[i])) {top = Math.abs(buf[i]); at = i}

  return top < 1e-4 ? -1 : at
}


console.log('\nEcho: a division arrives a division late')
{
  // Beats each division is worth, at 120 BPM -- half a second to the beat
  for (const [div, beats] of [['1/4', 1], ['1/8', 0.5], ['1/8D', 0.75],
      ['1/8T', 1 / 3], ['1/2', 2], ['1/16', 0.25]]) {
    const d = await echoDriver({divL: div, divR: div})
    const [L] = d.run(800, impulse)   // ~2.1s
    const want = Math.round(beats * 0.5 * RATE)
    const got  = tap(L)

    check(`${div.padEnd(5)} lands at ${(want / RATE).toFixed(4)}s`,
      got == want, `${(got / RATE).toFixed(4)}s`)
  }
}


console.log('\nEcho: the time follows the tempo')
{
  for (const bpm of [60, 120, 140]) {
    const d = await echoDriver({divL: '1/4', divR: '1/4'}, bpm)
    const [L] = d.run(1400, impulse)
    const want = Math.round(60 / bpm * RATE)
    const got  = tap(L)

    check(`1/4 at ${String(bpm).padStart(3)} BPM`, got == want,
      `${(got / RATE).toFixed(4)}s want ${(want / RATE).toFixed(4)}s`)
  }
}


console.log('\nEcho: the two sides are set apart')
{
  const d = await echoDriver({divL: '1/4', divR: '1/8'})
  const [L, R] = d.run(800, impulse)

  check('left  1/4 = 0.5s',  tap(L) == 24000, `${(tap(L) / RATE).toFixed(4)}s`)
  check('right 1/8 = 0.25s', tap(R) == 12000, `${(tap(R) / RATE).toFixed(4)}s`)
}


console.log('\nEcho: same tail as the Delay it is built on')
{
  // Everything past the times is Delay's, so a matching pair must agree to the
  // sample -- feedback, ping-pong and damping included.
  const fx = {feedback: 0.7, pong: 0.35, smooth: 0.5}
  const e  = await echoDriver({divL: '1/4', divR: '1/8', ...fx})
  const dl = await driver('Delay', {delayL: 0.5, delayR: 0.25, ...fx})

  const ec = e.run(600, impulse)
  const dc = dl.run(600, impulse)

  let diff = 0
  for (let ch = 0; ch < 2; ch++)
    for (let i = 0; i < ec[ch].length; i++)
      diff = Math.max(diff, Math.abs(ec[ch][i] - dc[ch][i]))

  check('Echo 1/4,1/8 at 120 == Delay 0.5s,0.25s', diff == 0, `max ${diff}`)
  check('and it is not silence', 0.01 < peak(ec[0]), peak(ec[0]).toFixed(4))
}


console.log('\nEcho: a time past the delay line is clamped, not wrapped')
{
  // 32/1 is 128 beats -- over two minutes at 60 BPM, against an 8s line
  const d = await echoDriver({divL: '32/1', divR: '32/1'}, 60)
  const out = d.run(200, impulse)

  check('held at MAX_DELAY', d.comp.dly[0][0] == 8, `${d.comp.dly[0][0]}s`)
  check('output stays finite', finite(out))
}


console.log('\nEcho: a tempo change moves the head without breaking it')
{
  const d = await echoDriver({divL: '1/4', divR: '1/4', feedback: 0.8}, 120)
  const out = d.run(1200, impulse, b => {if (b == 300) d.bpm(90)})

  check('output stays finite', finite(out))
  check('the tail survives the change', 1e-4 < peak(out[0].subarray(100000)),
    peak(out[0].subarray(100000)).toFixed(4))
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
