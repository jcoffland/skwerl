// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// FamiTracker's files (algo/famitracker.js, docs/NES_Instrument.md): a real module
// read for its 2A03 instruments, its sequences and its DPCM; those turned into
// NES Instrument banks and an NES DMC key map; and `.fti` written and read
// back, from a module and from our own instruments.
//
// test/fixtures/nes_07-simple.ftm is Phillip Miller's ("redactionary"), from
// his Free NES Music Pack, free to use for anything.
//
//   test/build.sh && node test/famitracker.js
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {WORK}        from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const here = dirname(fileURLToPath(import.meta.url))
const ft   = await import(join(WORK, 'algo/famitracker.js'))
const {blankInstrument} = await import(join(WORK, 'algo/nesInst.js'))
const {base64ToBytes}   = await import(join(WORK, 'algo/util.js'))

const bytes = readFileSync(join(here, 'fixtures/nes_07-simple.ftm'))
const mod   = ft.readFTM(bytes)
const named = name => mod.instruments.find(i => i.name == name)


// The module, as FamiTracker 0.4.6 wrote it
check('a 0.4.6 module', mod.version == 0x440, mod.version.toString(16))
check('16 2A03 instruments, nothing skipped',
  mod.instruments.length == 16 && !mod.skipped, mod.instruments.length)
same('a volume sequence with its loop', named('Pulse1a').seqs.vol,
  {steps: [2, 3, 5, 7, 11, 13, 11, 7, 5, 3, 2, 2, 2, 2, 2], loop: 9,
    release: -1, setting: 0})
same('...and a looped arpeggio', named('Button1').seqs.arp.steps,
  [0, 7, 12, 0, -7, -12, 0, 7, 12, 0, -7])
same('five DPCM samples, each 16 L + 1 bytes',
  mod.samples.map(s => s.bytes.length % 16), [1, 1, 1, 1, 1])
same('the DPCM instrument maps C-3 to E-3',
  named('DPCMa').dpcm.map(a => [a.note, a.sample, a.rate]),
  [[36, 1, 15], [37, 2, 15], [38, 3, 15], [39, 4, 15], [40, 5, 15]])


// Into ours: a bank an instrument, the DPCM as a key map in MIDI notes
{
  const banks = ft.banksOfFT(bytes)
  check('a bank an instrument, the DPCM one a bank a sample',
    banks.length == 20, banks.length)
  const l1 = banks[1].layers[0]
  same('...a preset named for it, its sequences kept', [banks[1].name,
    l1.target, l1.arp.steps, l1.arp.mode, l1.duty.steps],
  ['Pulse2a', 'pulse', [-12, 0], 'absolute', [1, 0, 2]])

  // The channel each is made for, from the notes its module plays it on
  same('notes a channel, from the patterns', [named('Pulse2a').notes,
    named('Noiseb (Bass C)').notes], [[0, 8, 0, 0, 0], [0, 0, 0, 12, 0]])
  const of = name => banks.find(b => b.name == name)
  same('...so its target', ['Pulse2a', 'Trianglea (Soft)',
    'Noiseb (Bass C)'].map(n => of(n).layers[0].target),
  ['pulse', 'triangle', 'noise'])
  same('...one never played, by its name', ['Triangleb (Tom)',
    'Noisea (HiHat A)', 'Button1'].map(n => of(n).layers[0].target),
  ['triangle', 'noise', 'pulse'])
  same('...a string is not a triangle', ft.targetOf({name: 'String',
    seqs: {}, dpcm: []}), 'pulse')
  const kit = banks.filter(b => b.layers[0].target == 'dmc')
  same('...the DPCM one a DMC preset a sample, named for it, lowest key first',
    kit.map(b => b.name), mod.samples.map(s => s.name.replace(/\.dmc$/i, '')))
  same('...at the rate its key plays it', kit.map(b => b.layers[0].rate),
    [15, 15, 15, 15, 15])
  check('...whose bytes come through whole',
    base64ToBytes(kit[2].layers[0].bytes).length == 913)
}


// A fixed arpeggio counts FamiTracker's notes; ours counts MIDI's
{
  const inst = ft.instOf({name: 'k', seqs: {arp: {steps: [36, 24], loop: -1,
    release: -1, setting: 1}}})
  same('fixed arp: FamiTracker C-3 is MIDI C3', [inst.arp.mode, inst.arp.steps],
    ['fixed', [48, 36]])
  same('...and no duty sequence is none, FamiTracker\'s 12.5%, not a blank 50%',
    inst.duty.steps, [])
}


// .fti: every instrument a module holds, written and read back the same
{
  const files = ft.ftiOfFTM(bytes)
  check('one .fti an instrument', files.length == 16, files.length)

  const back = files.map(f => ft.readFTI(f.bytes))
  check('...each reads back with its sequences', back.every((b, i) =>
    JSON.stringify(b.seqs) == JSON.stringify(mod.instruments[i].seqs)))
  same('...and the DPCM one with its samples', back[7].samples.map(s =>
    [s.slot, s.name, s.bytes.length]), mod.samples.map(s =>
    [s.slot, s.name, s.bytes.length]))
  same('...named by slot, not place', files[12].name, '0E Button1')

  const kit = ft.banksOfFT(files[7].bytes)
  same('...the DPCM one opens as a DMC preset a sample',
    kit.map(b => b.layers[0].target), ['dmc', 'dmc', 'dmc', 'dmc', 'dmc'])
}


// Ours as .fti and back: what FamiTracker would be handed is what we had
{
  const inst = {...blankInstrument(), name: 'Mine',
    vol:   {steps: [15, 9, 4, 0], loop: -1, release: 1},
    arp:   {steps: [60, 64], loop: 0, release: -1, mode: 'fixed'},
    pitch: {steps: [1, -1], loop: 0, release: -1, mode: 'absolute'}}
  const back = ft.instOf(ft.readFTI(ft.writeFTI(ft.ftOf(inst))))
  same('our instrument through .fti and back', back, inst)
}


done('famitracker')
