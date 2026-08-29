// Velocity crosses the MIDI boundary and nowhere else.
//
//   node test/midi.js
//
// Run test/build.sh first.  A note arriving from a keyboard used to put a raw
// 0-127 byte on the wire while a Piano Roll and a Beat Seq put 0-1 there, so
// the same patch was 127x too loud from one and silent from the other -- and
// MIDI Out sent the 0-1 value back out as a byte, where 0.8 truncates to 0,
// which is a note-off.  The conversion belongs at the edges that speak MIDI.
import {join} from 'path'
import {WORK} from './harness.js'

// MIDIHandler binds a page unload handler in its constructor
globalThis.window ??= {addEventListener() {}}

const {default: MIDIHandler} = await import(join(WORK, 'engine/MIDIHandler.js'))
const {velFromMIDI, velToMIDI} = await import(join(WORK, 'engine/note.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(46)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const near = (a, b) => Math.abs(a - b) < 1e-6


console.log('a note off the wire arrives as 0..1')
{
  const h    = new MIDIHandler()
  const seen = []
  h.on('note', d => seen.push(d))

  h.handle('dev', [0x90, 60, 127])
  h.handle('dev', [0x90, 62, 100])
  h.handle('dev', [0x80, 60, 0])

  check('full velocity is 1', near(seen[0].velocity, 1), `${seen[0].velocity}`)
  check('...and is a note on', seen[0].on)
  check('100 is 100/127', near(seen[1].velocity, 100 / 127),
    `${seen[1].velocity}`)
  check('a note off is off', !seen[2].on && seen[2].velocity === 0)

  // A note-on with velocity 0 is a note-off, and must not read as one on
  h.handle('dev', [0x90, 64, 0])
  check('a zero-velocity note on is a note off', !seen[3].on)
}


console.log('\nwhat goes out is a byte again')
{
  const h   = new MIDIHandler()
  const out = []
  h.outputDev = {send: msg => out.push(msg)}

  h.sendNote({channel: 0, note: 60, velocity: 1,       on: true})
  h.sendNote({channel: 0, note: 62, velocity: 0.8,     on: true})
  h.sendNote({channel: 2, note: 64, velocity: 100 / 127, on: true})
  h.sendNote({channel: 0, note: 60, velocity: 0,       on: false})

  check('1 goes out as 127', out[0][2] === 127, `${out[0][2]}`)
  check('0.8 goes out as 102, not 0', out[1][2] === 102, `${out[1][2]}`)
  check('...on the channel it was given', out[2][0] === 0x92, `${out[2][0]}`)
  check('a note off carries velocity 0', out[3][2] === 0 && out[3][0] === 0x80)

  const bytes = out.flat()
  check('every byte is a legal MIDI byte',
    bytes.every(b => Number.isInteger(b) && 0 <= b && b <= 127 || 0x80 <= b))
}


console.log('\na note that cannot be named is not sent')
{
  // A sink has no outputs, so it is driven directly rather than through driver()
  const {default: MIDIOut} = await import(join(WORK, 'audio/MIDIOut.js'))
  const buf = v => [new Float32Array(128).fill(v)]

  const sent = freq => {
    const out  = []
    const ctx  = {voices: [{active: true}], rate: 48000, onNote: v => out.push(v)}
    const comp = new MIDIOut(ctx)

    comp.process({gate: buf(1), freq: buf(freq), vel: buf(0.8),
      channel: new Float32Array([1])}, {}, ctx)
    return out
  }

  check('440Hz is note 69', sent(440)[0]?.note === 69, `${sent(440)[0]?.note}`)
  check('...at the velocity given', near(sent(440)[0]?.velocity, 0.8))
  check('20kHz names no note, so none is sent', !sent(20000).length)
  check('1Hz names no note either', !sent(1).length)
  check('a silent note port sends nothing', !sent(0).length)
}


console.log('\nthe pair round trips')
{
  let worst = 0
  for (let b = 0; b <= 127; b++)
    worst = Math.max(worst, Math.abs(velToMIDI(velFromMIDI(b)) - b))

  check('every byte survives the round trip', worst === 0, `worst ${worst}`)
  check('out of range is clamped, not wrapped',
    velToMIDI(2) === 127 && velToMIDI(-1) === 0)
}


// A Piano Roll bank goes out to a .mid and comes back through the same pair
console.log('\na pattern survives the round trip')
{
  const {default: MIDIFile} = await import(join(WORK, 'algo/MIDIFile.js'))

  const trip = (notes, ch = 0) => MIDIFile
    .parse(MIDIFile.write([{notes}], ch).buffer)
    .tracks.flatMap(t => t.notes)

  const r4   = n => Math.round(n * 10000) / 10000
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

  const notes = [
    {t: 0,    dur: 1,    note: 60,  vel: 1},
    {t: 1,    dur: 0.5,  note: 64,  vel: 0.8},
    {t: 1.5,  dur: 0.25, note: 127, vel: 0.5},
    {t: 3.75, dur: 2,    note: 0,   vel: 0.25},
  ]
  const back = trip(notes)

  check('every note comes back',
    same(notes.map(n => n.note), back.map(n => n.note)))
  check('...at the beat it was on',
    same(notes.map(n => n.t), back.map(n => r4(n.t))))
  check('...for as long as it was held',
    same(notes.map(n => n.dur), back.map(n => r4(n.dur))))

  // 7 bits is all a MIDI velocity has, so a round trip lands within one step
  const worst = Math.max(...notes.map((n, i) => Math.abs(back[i].vel - n.vel)))
  check('...at its velocity, within one step', worst <= 1 / 127,
    `worst ${worst.toFixed(4)}`)

  // Two notes of one pitch sounding at once: an overlapping repeat, or two
  // parts on one channel.  Keyed by pitch alone, the second used to eat the
  // first and inherit its note off.
  const over = trip([{t: 0, dur: 2, note: 60, vel: 1},
    {t: 1, dur: 2, note: 60, vel: 0.5}])

  check('overlapping notes of one pitch both survive', over.length === 2,
    `${over.length} of 2`)
  check('...each with its own start and length',
    same([[0, 2], [1, 2]], over.map(n => [r4(n.t), r4(n.dur)]).sort()))

  check('a bank is a track', MIDIFile.parse(MIDIFile.write(
    [{notes: [notes[0]]}, {notes: [notes[1]]}], 0).buffer).tracks.length === 2)

  // A pitch outside the MIDI range has no note to write.  Masking it to 7 bits
  // moved it to a wrong one; it is dropped, as MIDI Out drops it.
  const wild = trip([{t: 0, dur: 1, note: 200, vel: 1},
    {t: 0, dur: 1, note: -5, vel: 1}, {t: 0, dur: 1, note: 60, vel: 1}])

  check('a pitch off the MIDI range is not written',
    same([60], wild.map(n => n.note)), wild.map(n => n.note).join())
}


// One note on, no note off, then end of track a beat later
console.log('\na note left sounding at the end of a track')
{
  const {default: MIDIFile} = await import(join(WORK, 'algo/MIDIFile.js'))
  const trk = [0x00, 0x90, 0x3c, 0x64,           // note on, C4, vel 100
    0x83, 0x60, 0xff, 0x2f, 0x00]                // +480 ticks, end of track

  const file = Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,          // MThd, length 6
    0, 0,  0, 1,  0x01, 0xe0,                    // format 0, 1 track, 480 ppq
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, // MTrk
    ...trk])

  const {tracks} = MIDIFile.parse(file.buffer)
  const n = tracks[0]?.notes[0]

  check('it is kept, not dropped', tracks[0]?.notes.length === 1,
    `${tracks[0]?.notes.length ?? 0} note(s)`)
  check('...held to the end of the track', n && n.t === 0 && n.dur === 1,
    n ? `t ${n.t} dur ${n.dur}` : '')
  check('...at the velocity it started with', n && near(n.vel, 100 / 127))
}


// The output device list was built from `this.inputs`, so every value the
// settings dialog offered was an INPUT port's id -- which setOutput looked for
// among the outputs and never found.  MIDI Out could not send anything at all,
// and allNotesOff was dead with it.
console.log('\nthe MIDI output list is the outputs')
{
  const sent = []
  const port = (id, name) =>
    ({id, name, manufacturer: 'Acme', send: m => sent.push([...m])})

  const h = new MIDIHandler()
  h.inputs.set('in-1',   port('in-1',  'Keys'))
  h.inputs.set('in-2',   port('in-2',  'Pads'))
  h.outputs.set('out-1', port('out-1', 'Synth'))
  h.outputs.set('out-2', port('out-2', 'Rack'))

  const {inputs, outputs} = h.devices
  const ids = list => list.map(d => d.id).join(',')

  check('the inputs are the inputs, behind Any', ids(inputs) == 'Any,in-1,in-2',
    ids(inputs))
  check('...and the outputs are the OUTPUTS', ids(outputs) == 'out-1,out-2',
    ids(outputs))

  // The dialog stores dev.id, so that is what has to resolve
  h.setOutput(outputs[0].id)
  check('a listed output resolves to a port', h.outputDev?.id == 'out-1',
    `${h.outputDev?.id}`)

  h.sendNote({channel: 0, note: 60, velocity: 0.8, on: true})
  h.sendNote({channel: 0, note: 60, velocity: 0, on: false})
  check('...so a note reaches it', sent.length == 2, JSON.stringify(sent))
  check('...as a note on and a note off',
    sent[0]?.[0] == 0x90 && sent[1]?.[0] == 0x80 && sent[0]?.[2] == 102,
    sent.map(m => m.join(' ')).join(' | '))

  sent.length = 0
  h.allNotesOff()
  check('...and allNotesOff is no longer dead',
    sent.length == 16 && sent[0][1] == 123, `${sent.length} messages`)

  // `None` in the dialog: an output that has been picked needs a way back off
  sent.length = 0
  h.setOutput('')
  check('None releases the device it drops', sent.length == 16,
    `${sent.length} messages`)

  sent.length = 0
  h.sendNote({channel: 0, note: 60, velocity: 0.8, on: true})
  check('...and then sends nothing', !sent.length, `${sent.length} messages`)
}


// A note held when the transport halts is nobody's to end: a pause never runs
// the MIDI Out again, and a stop rebuilds it with no memory of the note.  So it
// hung on the device until something else happened to switch it off.  What this
// side sent is what this side has to take back.
console.log('\na note held when the transport halts')
{
  const sent = []
  const h = new MIDIHandler()
  h.outputs.set('o', {id: 'o', name: 'Synth', manufacturer: 'Acme',
    send: m => sent.push([...m])})
  h.setOutput('o')

  const offs = () => sent.filter(m => (m[0] & 0xf0) == 0x80)
  const key  = (ch, n) => ch * 128 + n

  h.sendNote({channel: 0, note: 60, velocity: 0.8, on: true})
  h.sendNote({channel: 0, note: 64, velocity: 0.8, on: true})
  h.sendNote({channel: 3, note: 48, velocity: 0.8, on: true})
  h.sendNote({channel: 0, note: 64, velocity: 0,   on: false})

  check('what went out is remembered',
    h.held.size == 2 && h.held.has(key(0, 60)) && h.held.has(key(3, 48)),
    [...h.held].join(','))

  sent.length = 0
  h.allNotesOff()

  check('the halt ends each of them', offs().length == 2,
    offs().map(m => `ch${m[0] & 15} n${m[1]}`).join(' '))
  check('...on the channel it went out on',
    offs().some(m => (m[0] & 15) == 0 && m[1] == 60) &&
    offs().some(m => (m[0] & 15) == 3 && m[1] == 48))
  check('...with the all-notes-off behind them',
    sent.filter(m => (m[0] & 0xf0) == 0xb0 && m[1] == 123).length == 16)
  check('...and owes nothing after', !h.held.size)

  // The one it already ended is not ended twice, and an idle stop is quiet
  sent.length = 0
  h.allNotesOff()
  check('a second halt sends no stray offs', !offs().length,
    `${offs().length} offs`)

  // velToMIDI can round a tiny velocity to zero, and 0x90 at velocity 0 IS an
  // off -- so it is not a note anything is holding
  sent.length = 0
  h.sendNote({channel: 0, note: 72, velocity: 0.001, on: true})
  check('a note on that rounds to velocity 0 is not held',
    sent[0][2] == 0 && !h.held.size, `v${sent[0][2]}, held ${h.held.size}`)
}


console.log(failed ? `\n${failed} check(s) failed` : '\nMIDI ok')
process.exit(failed ? 1 : 0)
