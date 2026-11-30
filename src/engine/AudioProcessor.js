// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import AudioGraph     from './AudioGraph.js'
import MsgIndexMap    from './MsgIndexMap.js'
import MsgQueue       from './MsgQueue.js'
import MsgType, {typeName} from './MsgType.js'
import RingBuffer     from './RingBuffer.js'
import VoiceManager   from './VoiceManager.js'
import AudioUtil      from './AudioUtil.js'
import Updater        from './Updater.js'
import WaveKernel from '../algo/WaveKernel.js'
import FFT            from '../algo/FFT.js'
import seedSource     from '../algo/seed.js'
import {MIN_BPM, MAX_BPM, barBeats, parseSig} from './MusicalTime.js'
import {releaseBuses}  from './buses.js'
import {outputStage, dBToGain, DEFAULT_HEADROOM, DEFAULT_SOFT_CLIP}
  from './outputStage.js'


// Blocks between CPU reports -- ~12Hz, which is as often as an outline color is
// worth moving
const CPU_BLOCKS = 32

// Samples the output is ramped down over at the song's end.  A song may well
// end mid-sound, and a jump straight to silence is a click.
const END_FADE = 128

// Blocks between transport position reports -- ~47Hz at 48k, so a marker drawn
// at 60Hz has a fresh number nearly every frame.  The reader coalesces by index
// (see AudioEngine.readMsgQueue), so a report nobody gets to costs only the push.
const POS_BLOCKS = 8


class AudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super(options)

    const {readBuf, writeBuf, recBuf, fftWASM, wtWASM, nVoices = 4, bpm = 120,
      fade = 0} = options.processorOptions

    this.ctx = {
      // Scans every port buffer for NaN and throws -- a development aid.  Costs
      // ~0.3% of a core on a 20 component patch, so it stays off in normal use:
      // the backstop that is always on watches the bus instead, and only goes
      // looking for the component once it has found one (see onBadAudio).
      debug:     false,
      nVoices,
      rate:      sampleRate,
      invRate:   1 / sampleRate,
      // A fresh seed on every call, so each component that wants randomness gets
      // its own stream -- genuinely its own; see algo/seed.js for
      // why handing out raw LCG states was not.  Started somewhere new each
      // session, so a patch is not the same noise every time it is opened.
      nextSeed:  seedSource((Math.random() * 0x100000000) >>> 0),
      bps:       new Float32Array(_BLOCK_),
      bpm:       new Float32Array(_BLOCK_),
      bpmOut:    new Float32Array(_BLOCK_),
      phase:     new Float32Array(_BLOCK_),
      beat:      0,   // Absolute beats elapsed at block start (f64, non-wrapping)
      // The song's own end, for a component that measures a cycle against the
      // arrangement rather than the beat (see Curve).  `songLength` is in beats,
      // or seconds when `songTimed`; 0 is a song with no end.  `songTime` is
      // where the transport is in seconds, which `time` is not -- the audio
      // clock's zero is not the song's, and a loop rewinds one but not the other.
      songLength: 0,
      songTimed:  false,
      songTime:   0,
      // Beats in a bar, from the project's time signature.  What a length in
      // bars is worth to a component that keeps one of its own (see Lanes)
      // -- the transport counts beats and nothing else, so a bar is only ever
      // this many of them.
      barBeats:   4,
      // ...and the signature it came from, for anything that has to COUNT a bar
      // rather than measure it -- 6/8 is three beats but six pulses.
      sig:        {top: 4, bottom: 4},
      grooveOut: new Float32Array(_BLOCK_),
      groove:    new Float32Array(_BLOCK_),
      // ...and whether anything claimed those two buses this block.  A Groove
      // Out and a BPM Out drive them by writing every block, so a block nobody
      // wrote is the only sign the engine gets that the writer has gone (see
      // computeBlockCtx).
      grooveHeld: false,
      bpmHeld:    false,
      update: (...args) => this.onStateUpdate(...args),
      // Something the patch should know about but that is not an error -- a
      // voice-domain conflict, say.  Surfaced in the status bar.
      warn:   msg => this.postPortMessage('warn', msg),
      // Per-component voice widths and memory, for the inspector.  Posted on a
      // shape change only -- see AudioGraph._reanalyze.
      voiceStats: rows => this.postPortMessage('voices', rows),
      // A component recording something too long to hold.  It allocates the
      // window itself, so the take starts on the sample the button was pressed
      // on; this asks the main thread for somewhere to flush it (see Sampler,
      // engine/samplePages.js).
      take: (id, msg) => this.postPortMessage('take', {id, msg}),
      // Message indices for ports that did not exist when their component was
      // echoed: a strip added, a control dropped on a compound's face.  The
      // UI addresses a port by its index and cannot work one out -- they are
      // handed out here (see AudioGraph._mapFace, onEdit).
      ports:  rows => this.postPortMessage('ports', rows),
    }

    FFT.attach(fftWASM)
    WaveKernel.attach(wtWASM)

    // Notes leaving the engine.  A MIDI Out sends its own, so this is the one
    // route out and it needs no per-pool wiring.
    this.ctx.onNote = data => this.postPortMessage('note', data)
    this.voiceMan   = new VoiceManager(this.ctx)

    this.ctx.util = new AudioUtil(this.ctx)
    this.bpm      = bpm    // the project's own, which a BPM Out overrides
    this.ctx.bpmOut.fill(bpm)

    this.phase    = 0
    this.beat     = 0   // Absolute beats elapsed (f64, non-wrapping)
    this.playing  = false
    this.length   = 0   // Song length, in beats or seconds; 0 = no end
    this.timed    = false   // ...which of those `length` is in
    this.loop     = false
    this.loopStart = 0  // The looped region, in the same unit as `length`
    this.loopEnd   = 0
    this.endAt    = -1  // Sample the song ends on inside this block, else -1
    this.wrap     = false   // ...and whether that end is a loop, not the song's
    this.frames   = 0   // Frames the transport has run, for a length in time
    this.headroom = dBToGain(DEFAULT_HEADROOM)
    this.softClip = DEFAULT_SOFT_CLIP

    // The transport's fade, in seconds: play ramps what is heard up and a halt
    // waits for it to ramp down, so neither clicks.  Live playback only -- a
    // render and the tests leave it at 0 and start and stop on the sample.
    this.fadeLen  = Math.round(fade * sampleRate)   // ...in samples
    this.level    = 0       // where the ramp is, 0 to fadeLen: a count, so
                            // arriving at either end is exact
    this.halting  = null    // 'stop' or 'kill', owed once it reaches 0
    this.halts    = []      // the tags of whoever is waiting on that

    // What was played, unfaded, for the recorder (see AudioRecorder): stereo
    // interleaved, whole blocks only, and only while it asks
    this.rec       = recBuf && new RingBuffer(recBuf, Float32Array)
    this.recording = false
    this.recBlock  = new Float32Array(2 * _BLOCK_)
    this.recLost   = 0      // frames the ring had no room for
    this.readQ   = new MsgQueue(new RingBuffer(readBuf),  true)
    this.writeQ  = new MsgQueue(new RingBuffer(writeBuf), false)

    this.msgIdx   = new MsgIndexMap
    this.warnedIdx = new Set          // indices already warned about (stale msgs)
    this.resetOwed = false            // a RESET the ring had no room for
    this.graph   = new AudioGraph(this.msgIdx, this.ctx)
    this.graph.addListener((cmd, data) => this.onGraphCommand(cmd, data))

    this.port.onmessage = e => this.onPortMessage(e)

    // Timing
    this.timings  = 0
    this.totalMs  = 0
    this.peakMs   = 0
    this.cpuBlocks = 0
    this.cpuPlan   = -1
    this.breakPlan = -1
    this.addSysIndices()
    this.postPortMessage('stats', this.statsIdx)
    this.postPortMessage('bpm',   this.bpmIdx)
    this.postPortMessage('cpu',   this.cpuIdx)
    this.postPortMessage('pos',   this.posIdx)

    this.posBlocks = 0
    this.posBuf    = new Float32Array(2)   // [beat, seconds]
    this.posBytes  = new Uint8Array(this.posBuf.buffer)

    // Report the effective tempo at ~30Hz, and only when it moves, so the title
    // bar follows whatever drives it -- a BPM Out component, or the title bar.
    this.bpmUpdater = new Updater(ctx => {
      if (this.bpmSent == ctx.bpm[0]) return
      this.bpmSent = ctx.bpm[0]
      this.writeQ.push(MsgType.VALUE, this.bpmIdx, this.bpmSent)
    })
  }


  // The UI holds these indices from the announcements above, so a reset has to
  // hand back the same numbers: `next` restarts at 1 and no component is
  // registered yet, so add them first and always in this order.
  addSysIndices() {
    this.statsIdx = this.msgIdx.add('sys:stats')
    this.bpmIdx   = this.msgIdx.add('sys:bpm')
    this.cpuIdx   = this.msgIdx.add('sys:cpu')
    this.posIdx   = this.msgIdx.add('sys:pos')
  }


  postPortMessage(type, data) {this.port.postMessage({type, data})}
  onGraphCommand(cmd, data) {this.postPortMessage('cmd', {cmd, data})}


  // Stop: back to a standing start.  The transport rewinds, every voice is
  // released and the whole audio chain is rebuilt, so no component state
  // survives -- which is what makes this a stop rather than a longer pause.
  kill() {
    this.playing  = false
    this.phase    = 0
    this.beat     = 0
    this.frames   = 0
    this.ctx.beat = 0
    this.voiceMan.reset()

    // The rebuild re-registers every port under the index it already had (see
    // MsgIndexMap), so there is nothing to reset -- resetting would repack them
    // around whatever had been deleted this session and silently re-point every
    // index the UI holds.  Stale ones may become live again, so warn afresh.
    this.warnedIdx.clear()
    this.graph.rebuild()

    this.timings  = 0
    this.totalMs  = 0
    this.peakMs   = 0
    this.bpmSent  = undefined      // re-report the tempo the rebuild runs at

    // The rebuilt components know nothing of what the UI was watching, and this
    // is the only ordering that guarantees the resubscribe lands after them.
    this.postPortMessage('rebuilt')
  }


  // Stop or kill, once the ramp has taken what is heard down to nothing.  A kill
  // asked for during a stop's fade wins: it is the stronger of the two.
  halt(what, tag) {
    if (tag != undefined) this.halts.push(tag)
    this.halting = what == 'kill' || this.halting == 'kill' ? 'kill' : 'stop'

    if (!this.playing || !this.fadeLen) this.halted(true)
  }


  // The halt done, or overtaken by a play inside its fade -- and whoever asked
  // for it told which
  halted(done) {
    if (done) {
      this.playing = false
      this.level   = 0
      if (this.halting == 'kill') this.kill()
    }

    this.halting = null
    if (this.halts.length)
      this.postPortMessage('halted', {tags: this.halts, done})
    this.halts = []
  }


  // ctx.update from a component.  An index it never got -- a state port that is
  // not in its config -- would be refused by the queue and vanish, so it is said
  // out loud here instead: this is the one place the audio thread itself can send
  // a message to nowhere.  Once, since it would otherwise be every block.
  onStateUpdate(index, data, length) {
    if (!Number.isInteger(index) || index < 1) {
      if (this.warnedIdx.has('update')) return
      this.warnedIdx.add('update')
      return console.warn(`Audio: state update for no index (${index})`)
    }

    if (data instanceof Uint8Array)
      this.writeQ.push(MsgType.BLOCK, index, data, length)
    else this.writeQ.push(MsgType.VALUE, index, data)
  }


  onPortMessage(e) {
    const {type, data} = e.data

    switch (type) {
    case 'play':
      this.playing = true
      return this.halting && this.halted(false)
    case 'stop':
    case 'kill': return this.halt(type, data)
    case 'record': return this.recording = !!(data && this.rec)
    // A key held while the engine is off is not a note waiting to sound: the
    // pool would keep the gate raised and the note would arrive the moment the
    // transport started, with its key-up already long gone.  Dropped rather
    // than queued -- what was not playing did not hear it.
    case 'note': return this.playing ? this.graph.onMIDINote(data) : undefined
    case 'comp-note': return this.graph.note(data.id, data.note)
    case 'comp-edit': return this.graph.onEdit(data)
    // Answered whether the component had anything or not, so a caller waiting
    // on the reply is never left hanging
    case 'comp-dump':
      return this.postPortMessage('comp-dump',
        {tag: data.tag, dump: this.graph.dump(data.id)})
    // The transport tempo, from the title bar.  A BPM Out component writes the
    // same buffer every block, so it wins over this while one exists -- clear
    // the last reported value so the UI hears the effective tempo either way.
    case 'bpm':
      this.bpm = data
      this.ctx.bpmOut.fill(data)
      this.bpmSent = undefined
      return
    // The profiling clock's shared word, or null to stop measuring.  Its worker
    // costs real CPU (see ProfileClock), so this only arrives when the user
    // asks for it.
    case 'profile':
      this.ctx.clock = data ? new Int32Array(data) : null
      this.cpuPlan   = -1
      return

    // Project output stage.  Both are per project, not per Audio Out.
    case 'output':
      this.headroom = dBToGain(data.headroom)
      this.softClip = data.softClip
      return
    // Where the song ends -- in beats, or seconds when `timed` -- whether it
    // wraps, and over what.  A render passes loop false whatever the project
    // says: it has to end.  The meter rides along: it is part of what a length
    // in bars means, and the project sends this whenever either moves.
    case 'song':
      this.length = Math.max(0, data.length || 0)
      this.timed  = !!data.timed
      this.loop   = !!data.loop
      this.loopStart = Math.max(0, data.loopStart || 0)
      this.loopEnd   = Math.max(0, data.loopEnd   || 0)

      // No region marked is the whole song, which is what looping meant before
      // there were regions
      if (this.loopEnd <= this.loopStart) {
        this.loopStart = 0
        this.loopEnd   = this.length
      }

      this.ctx.songLength = this.length
      this.ctx.songTimed  = this.timed
      // The signature itself, since a bar's length and its count are different
      // questions and only the pair answers both.  `barBeats` is derived HERE,
      // once, rather than sent alongside: two numbers on the wire is how
      // `sigTop` came to disagree with the project it claimed to describe.
      this.ctx.sig        = parseSig(data.timeSig)
      this.ctx.barBeats   = Math.max(1e-6, barBeats(data.timeSig))
      return
    case 'seek': return this.seek(data)
    case 'cmd':
      if (data.cmd == 'reset' || data.cmd == 'load') this.renumber()
      return this.graph.command(data.cmd, data.data)
    }
  }


  // Every index handed out again from 1, and the UI told so IN the ring, where
  // it lands between the messages numbered the old way and the new.  Its
  // mailboxes cache the last message per index and replay it to a new listener,
  // so a Beat Seq given the number an Analyzer had was handed a spectrum as its
  // play head.  Owed where the ring is full, and sent before anything else is.
  renumber() {
    this.msgIdx.reset()
    this.warnedIdx.clear()
    this.addSysIndices()
    this.resetOwed = !this.writeQ.push(MsgType.RESET, 0, 0)
  }


  readMessages() {
    while (this.msgIdx != undefined) {
      const msg = this.readQ.pop()
      if (!msg) break

      const cb = this.msgIdx.get(msg.index)
      // Stale message for a removed component (e.g. a MIDI mapping that
      // outlived its target): drop it and warn once, never crash.  An UNSUB is
      // expected rather than stale -- the UI gives up its last listener after
      // the component it was watching has already gone.
      if (cb === undefined) {
        if (msg.type != MsgType.UNSUB) this.warnStaleIndex(msg.index, msg.type)
        continue
      }
      if (typeof cb == 'function') cb(msg)
    }
  }


  // What was dropped says as much as where it was going: a VALUE is a control
  // that moved and did nothing, a SUB is a view left watching a port that has
  // gone (see AudioEngine.resubscribe).  Named by the key the index was handed
  // out for, which the map keeps even once the port has stopped registering --
  // an index alone names nothing.  Once per index, so a dragged knob cannot fill
  // the console.
  warnStaleIndex(index, type) {
    if (this.warnedIdx.has(index)) return
    this.warnedIdx.add(index)

    const key = this.msgIdx.keyOf(index)
    console.warn(`Audio: dropped ${typeName(type)} for ` +
      (key ? `${key} (index ${index}), which is not registered`
        : `unknown index ${index}`))
  }


  // The MEAN of the block times, not their RMS.  Date.now() moves in whole
  // milliseconds against a 2.67ms block, so a block reads 0 or 1 -- right on
  // average, but its square is not: the RMS read sqrt(t) for t, a graph using
  // 4% showed 12% (2026-08-13, fixed 2026-10-08).
  computeStats(start, end) {
    const delta   = end - start
    this.totalMs += delta
    if (this.peakMs < delta) this.peakMs = delta

    if (++this.timings == 256) {
      const meanMs = this.playing ? this.totalMs / 256 : 0
      const peakMs = this.playing ? this.peakMs : 0
      const usage  = meanMs * sampleRate / _BLOCK_ / 1000
      this.timings = 0
      this.totalMs = 0
      this.peakMs  = 0
      this.writeQ.push(MsgType.VALUE, this.statsIdx, usage)
    }
  }


  // Where the transport is, for the timeline marker: beats and seconds both, so
  // a ruler can label either without being told which the song was set in.
  reportPos() {
    if (++this.posBlocks < POS_BLOCKS) return
    this.posBlocks = 0
    this.posBuf[0] = this.beat
    this.posBuf[1] = this.frames / sampleRate

    this.writeQ.push(MsgType.BLOCK, this.posIdx, this.posBytes,
      this.posBytes.length)
  }


  // Put the transport at `pos` -- beats, or seconds when the song is timed.
  // Everything song-locked is closed-form off ctx.beat (see PlayHead), so it
  // lands in the right place on the next sample with nothing to tell it.  What
  // integrates -- a delay's tail, an envelope in its release, a free-running
  // oscillator's phase -- carries on as it was, which is what a seek means
  // anywhere else too.
  //
  // The two counters are independent: beats follow the tempo, frames are wall
  // time.  Only one of them is what the position was given in, so the other is
  // worked out at the tempo running now -- exact while it holds, an estimate
  // once the graph moves it.  Same caveat a length in bars carries.
  seek(pos) {
    pos = Math.max(0, +pos || 0)
    const bps = Math.min(Math.max(this.ctx.bpmOut[0], MIN_BPM), MAX_BPM) / 60

    if (this.timed) {
      this.frames = Math.round(pos * sampleRate)
      this.beat   = pos * bps
    } else {
      this.beat   = pos
      this.frames = Math.round(pos / bps * sampleRate)
    }

    this.phase    = this.beat - Math.floor(this.beat)
    this.ctx.beat = this.beat
  }


  // Which wires the plan had to break for itself, so the Inspector can say so
  // (see BufferEngine.implicitBreaks).  Checked every block because that is an
  // integer compare, and sent only when the plan behind it moved.
  //
  // Version 0 stands for "no plan": an edit invalidates it, and reporting that
  // as an empty list is what clears a warning about a loop the user has just
  // taken out.  The real list arrives when the next block rebuilds the plan.
  reportBreaks() {
    const engine = this.graph.bufEngine
    const version = engine.plan ? engine.planVersion : 0
    if (this.breakPlan == version) return

    this.breakPlan = version
    this.postPortMessage('breaks', engine.implicitBreaks())
  }


  // What each component cost, while profiling is on.  The ids ride a separate
  // message: they are strings, and they only move when the plan is recompiled.
  reportCPU() {
    if (++this.cpuBlocks < CPU_BLOCKS) return
    this.cpuBlocks = 0

    const engine = this.graph.bufEngine

    if (this.cpuPlan != engine.planVersion) {
      this.cpuPlan = engine.planVersion
      this.postPortMessage('cpu-ids', engine.planIds())
    }

    const bytes = engine.profile()
    if (bytes) this.writeQ.push(MsgType.BLOCK, this.cpuIdx, bytes, bytes.length)
  }


  computeBlockCtx(inputs, outputs, ctx) {
    ctx.inputs  = inputs
    ctx.outputs = outputs
    ctx.frame   = currentFrame
    ctx.time    = currentTime

    // A bus whose writer has gone goes back before the transport reads it
    if (releaseBuses(ctx, this.bpm))
      this.bpmSent = undefined     // so the title bar hears the tempo come back

    // Compute BPM, phase & groove
    const inv60SR = 1 / (60 * sampleRate)
    ctx.beat = this.beat   // Absolute beats at block start; integrate ctx.bps
    this.endAt = -1

    // A length in time is counted in frames, so it holds however the tempo
    // moves; one in bars is counted in beats, so it follows the tempo instead.
    const timed  = this.timed
    const at0    = this.frames
    const perSec = 1 / sampleRate

    ctx.songTime = at0 * perSec

    // Where the transport is heading: the loop region's end while the head is
    // inside it, else the song's own.  A region only takes hold once the head
    // reaches it, so playing in from before it runs through as written, and
    // anything past it plays out to the end.  A head ON its end wraps: that is
    // where a seek clamped to the song's end lands, and it ended the song.
    const pos0 = timed ? ctx.songTime : this.beat
    this.wrap  = this.loop && this.loopStart < this.loopEnd &&
      this.loopStart <= pos0 && pos0 <= this.loopEnd
    const bound = this.wrap ? this.loopEnd : this.length

    for (let i = 0; i < 128; i++) {
      // BPM
      const bpm  = Math.min(Math.max(ctx.bpmOut[i], MIN_BPM), MAX_BPM)
      ctx.bpm[i] = bpm
      ctx.bps[i] = bpm * inv60SR

      // Phase
      this.phase += ctx.bps[i]
      if (1 <= this.phase) this.phase -= 1
      ctx.phase[i] = this.phase
      this.beat   += ctx.bps[i]

      // That boundary, if it falls inside this block
      if (bound && this.endAt < 0 &&
        bound <= (timed ? (at0 + i + 1) * perSec : this.beat))
        this.endAt = i + 1

      // Groove
      let phase = (this.phase + ctx.grooveOut[i]) % 1
      if (phase < 0) phase += 1.0
      ctx.groove[i] = phase
    }

    // How far this block's start is from the song's end, in samples.  A fade
    // that has to arrive at exactly zero cannot be started inside the block the
    // song ends in -- there may be four samples left there -- so it is measured
    // from the end rather than from the block.
    this.toEnd = !this.length ? Infinity
      : timed ? this.length * sampleRate - at0
      : (this.length - ctx.beat) / ctx.bps[0]

    this.frames += _BLOCK_
  }


  // Ramp the song's last END_FADE samples down, and silence anything past the
  // end.  Runs on the blocks that fade falls across and no others.
  fadeOut(chans) {
    const n = this.toEnd
    if (END_FADE + _BLOCK_ <= n) return

    for (const ch of chans)
      for (let i = 0; i < _BLOCK_; i++) {
        const left = n - i
        if (left <= 0) ch[i] = 0
        else if (left < END_FADE) ch[i] *= left / END_FADE
      }
  }


  // The block as played, before the transport's ramp: a fade is how the
  // speakers are spared a click, and a pause is no part of the take.  Whole
  // blocks or nothing, so the channels stay interleaved in step; what is lost
  // to a full ring is said once room comes back.
  record([l, r]) {
    if (!this.recording) return

    if (this.rec.space() < this.recBlock.length) {
      this.recLost += _BLOCK_
      return
    }

    const buf = this.recBlock
    for (let i = 0; i < _BLOCK_; i++) {
      buf[2 * i]     = l[i]
      buf[2 * i + 1] = r[i]
    }

    this.rec.push(buf)

    if (this.recLost) {
      this.postPortMessage('rec-lost', this.recLost)
      this.recLost = 0
    }
  }


  // Toward silence while a halt is owed, full level otherwise, a sample at a
  // time.  The halt lands at the end of the block that arrives.
  ramp(chans) {
    const len = this.fadeLen
    const up  = !this.halting
    if (up && this.level == len) return

    let n = this.level

    for (let i = 0; i < _BLOCK_; i++) {
      n = up ? Math.min(len, n + 1) : Math.max(0, n - 1)
      const g = n / len
      for (const ch of chans) ch[i] *= g
    }

    this.level = n
    if (!n && this.halting) this.halted(true)
  }


  process(inputs, outputs) {
    const start = Date.now()
    if (this.resetOwed) this.resetOwed = !this.writeQ.push(MsgType.RESET, 0, 0)

    this.readMessages()

    // Zero outputs
    for (const ch of outputs[0]) ch.fill(0)

    if (this.playing) {
      this.computeBlockCtx(inputs, outputs, this.ctx)
      this.graph.processVoices(this.ctx)
      this.graph.process(this.ctx)

      if (outputStage(outputs[0], this.headroom, this.softClip))
        this.onBadAudio()
      else {
        if (!this.wrap) this.fadeOut(outputs[0])
        if (0 <= this.endAt) this.songEnd()
      }

      this.record(outputs[0])
      if (this.fadeLen) this.ramp(outputs[0])

      this.bpmUpdater.update(this.ctx)
      this.reportPos()
      this.reportBreaks()
      this.computeStats(start, Date.now())
      if (this.ctx.clock) this.reportCPU()
    }

    return true
  }


  // The transport reached a boundary inside this block: the loop region's end,
  // or the song's.  Ending hands the stop itself to the UI, which runs the same
  // one a button press does -- the chain is rebuilt, so play starts from the top
  // again.  The audio is already down; see fadeOut.
  //
  // A region in bars subtracts its span rather than rewinding to it, so the
  // overshoot carries and every pass is exactly one region long, still on the
  // beat -- a region in bars is a whole number of them.  One in time is not, so
  // there is no grid to stay on: that one rewinds the frame counter, which is
  // the jump any loop makes at a boundary off the grid.
  songEnd() {
    if (!this.wrap) {
      this.playing = false
      return this.postPortMessage('ended')
    }

    const span = this.loopEnd - this.loopStart

    if (this.timed) {
      this.frames = Math.round(this.loopStart * sampleRate)
      this.beat  -= span * this.ctx.bpm[0] / 60
    } else this.beat -= span

    this.phase = this.beat - Math.floor(this.beat)
  }


  // Something wrote a value that is not a number, and it reached the bus.  The
  // output stage has already silenced it; what is left is to say where it came
  // from and to stop, because an accumulator that has taken one holds it for
  // every block after this -- moving the offending knob back does not undo it.
  //
  // The UI runs its own stop from here, which rebuilds the chain and so clears
  // whatever latched.  A component reaching this is a bug in that component:
  // the graph is not meant to be able to produce one.
  onBadAudio() {
    const bad = this.graph.findBad()
    // An input says the port was poisoned on the way in rather than by the
    // component named -- a different bug, and a different place to look
    const at  = bad ? `${bad.id}.${bad.port}${bad.input ? ' (input)' : ''}`
      : 'the output'

    console.error(`Audio: not a number from ${at}`, bad?.buf)
    this.playing = false
    this.postPortMessage('halt', `Audio stopped: not a number from ${at}`)
  }
}


registerProcessor('audio-processor', AudioProcessor)

// Also the offline render's engine: it stands up the worklet's globals and
// drives this same class as fast as the CPU allows, so a render cannot drift
// from what playback does (see RenderWorker.js).
export default AudioProcessor
