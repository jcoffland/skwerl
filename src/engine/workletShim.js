// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The globals an AudioWorkletProcessor is given by its host, stood up so the
// same class can run somewhere without one -- the offline render (see
// RenderWorker.js), and test/lib/harness.js does the equivalent for the tests.
//
// Imported for its side effects, and it must be imported BEFORE anything that
// needs them: a module body runs after its imports', so importing this first is
// what puts `AudioWorkletProcessor` in place before AudioProcessor's `extends`
// clause is evaluated.  That ordering is the whole reason this is a module of
// its own rather than a few lines at the top of the worker -- doing it there
// would need a dynamic import, and a worker with a top-level await cannot be
// bundled as IIFE.
//
// Nothing on the main thread may import this: it would replace the real
// `registerProcessor` for the page.

export const worklet = {
  klass:  null,   // what registerProcessor was handed
  posted: [],     // what the processor has posted out through its port
}


globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = {
      postMessage: msg => worklet.posted.push(msg),
      close:       () => {},
      onmessage:   null,
    }
  }
}

globalThis.registerProcessor = (name, klass) => worklet.klass = klass

// A render sets the rate it is actually running at before it builds anything;
// this is only what the module graph sees as it loads (algo/util.js reads it).
globalThis.sampleRate   = 48000
globalThis.currentTime  = 0
globalThis.currentFrame = 0
