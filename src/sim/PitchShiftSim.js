// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const SIZE          = 4096
const HOP           = SIZE / 4
const RATE          = 48000
const BLOCK         = 128
const PIPELINE_WAIT = 8
const TOTAL_BLOCKS  = Math.floor(RATE * 5 / BLOCK)


class FrontEnd {
  samples = 0


  addBlock() {this.samples += BLOCK}


  getFrame(factor, frontFact, backFact) {
    const needed = SIZE * frontFact

    if (needed <= this.samples) {
      const hop     = HOP * frontFact
      this.samples -= hop

      // In the real implementation we would downsample the extra samples
      // Here we discard them
      this.samples  = Math.min(this.samples, needed - hop)

      return {factor, backFact}
    }

    return null
  }
}


class Pipeline {
  frame = null
  count = 0


  get empty() {return !this.frame}


  enqueue(frame) {
    if (!this.empty) throw TypeError('Pipeline overflow')
    this.frame = frame
    this.count = PIPELINE_WAIT
  }


  dequeue() {
    if (this.empty) return null

    if (!--this.count) {
      const frame = this.frame
      this.frame  = null
      return frame
    }
  }
}


class BackEnd {
  frames     = []
  olaSamples = 0
  outSamples = 0


  add(frame) {this.frames.push(frame)}


  render(frame) {
    const hopS       = HOP * frame.factor
    this.olaSamples += hopS
    const samples    = this.olaSamples / frame.backFact
    this.olaSamples -= samples * frame.backFact
    this.outSamples += samples
  }


  getBlock() {
    while (this.outSamples < BLOCK) {
      if (!this.frames.length) return false
      this.render(this.frames.shift())
    }

    this.outSamples -= BLOCK
    return true
  }


  getSamplesAvailable() {
    const be      = new BackEnd
    be.olaSamples = this.olaSamples
    be.outSamples = this.outSamples

    for (let frame of this.frames)
      be.render(frame)

    return be.outSamples
  }
}


class PitchShiftSim {
  lastFrontFactor = null


  constructor(name) {
    this.name     = name
    this.frontEnd = new FrontEnd
    this.pipeline = new Pipeline
    this.backEnd  = new BackEnd
  }


  computeFrontFact(factor) {
    if (factor <= 1) return 1
    return Math.round(Math.sqrt(factor))

    if (!this.lastFrontFactor || factor <= this.lastFrontFactor)
      return this.lastFrontFactor = factor

    return this.lastFrontFactor = Math.min(this.lastFrontFactor + 0.017, factor)
  }


  computeBackFact(factor) {
    if (factor == 1) return 1
    if (factor <= 1) return factor
    return factor / this.computeFrontFact(factor)
  }


  simulate(schedule) {
    console.log(`\n=== ${this.name} ===`)

    let inputSamples   = 0
    let blocksProduced = 0
    let blocksStarved  = 0
    let blocks         = 0

    for (let block = 0; block < TOTAL_BLOCKS; block++) {
      inputSamples += BLOCK
      const factor = schedule(inputSamples, RATE)

      const frameOut = this.pipeline.dequeue()
      if (frameOut) this.backEnd.add(frameOut)

      this.frontEnd.addBlock()
      const frontFact = this.computeFrontFact(factor)
      const backFact  = this.computeBackFact(factor)
      const frameIn   = this.frontEnd.getFrame(factor, frontFact, backFact)

      if (frameIn) this.pipeline.enqueue(frameIn)

      if (this.backEnd.getBlock()) blocksProduced++
      else blocksStarved++

      if (!(blocks++ % 1)) {
        const time = inputSamples / RATE

        console.log(`  b=${blocks} t=${time.toFixed(2)}s ` +
         `f=${factor.toFixed(2)} ` +
         `front=${frontFact.toFixed(1)} back=${(backFact).toFixed(1)} ` +
         `produced=${blocksProduced} starved=${blocksStarved}`)
      }
    }

    const starvedMs = (blocksStarved * BLOCK / RATE * 1000).toFixed(1)
    console.log(`  Total: produced=${blocksProduced} ` +
      `starved=${blocksStarved} (${starvedMs}ms)`)
  }
}



const simulate = (name, schedule) => new PitchShiftSim(name).simulate(schedule)


// Steady state
simulate("Constant 0st",   () => 1)
simulate("Constant +12st", () => 2)
simulate("Constant -12st", () => 0.5)
simulate("Constant +24st", () => 4)
simulate("Constant +60st", () => 32)

// Key transitions
simulate("0st -> +12st at t=1s",   (s, R) => s < R ? 1 : 2)
simulate("0st -> +60st at t=1s",   (s, R) => s < R ? 1 : 32)
simulate("+60st -> 0st at t=2s",   (s, R) => s < 2 * R ? 32 : 1)
simulate("+60st -> +12st at t=2s", (s, R) => s < 2 * R ? 32 : 2)
simulate("+12st -> +60st at t=2s", (s, R) => s < 2 * R ? 2 : 32)
