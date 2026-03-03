## I. Generic Audio Component Interface & Global Context

This standard defines the communication protocol between the **Global Engine** and its **Modular Components**. It is designed for sample-accurate performance and polyphonic voice management within a 128-sample block render quantum.

### 1. The Global Context (`ctx`)
The `ctx` object is passed to every `process()` call. It provides the "Source of Truth" for time and synchronization:
 *   **`sampleRate`**: The hardware sampling rate (e.g., 44100).
 *   **`samplePos`**: A 64-bit integer (`BigInt`) representing the absolute sample count since the engine started.
 *   **`bpm`**: A `Float32Array(128)` providing the tempo for every sample in the current block, allowing for audio-rate tempo modulation.
 *   **`phase`**: A `Float32Array(128)` "Master Phasor" (0.0 to 1.0) representing the current musical bar or loop position.

### 2. Interface Structure

Every component is a JavaScript class following this schema:
 *   **`static config()`**: Returns a JSON object describing inputs and outputs.
  *   **Types**:
    *   `audio`: 2D array `[voices][channels][128]`.
    *   `signal`: 2D array `[voices][128]`.
    *   `scalar`: 1D array `[voices]` (one value per block).
    *   `enum`: A single string value per block chosen from a list of "choices" in the config.

  *   **`constructor()`**: Initializes persistent state (e.g., phase accumulators, filter memories, or wavetable buffers).

  *   **`update()`**: Called ~30Hz. It must populate a `1024` $f32$ buffer with one "ideal" (unmodulated) cycle of the current signal for UI visualization.

  *   **`process(inputs, outputs, ctx)`**: The high-priority DSP loop. Logic must be sample-accurate, iterating through the 128-sample buffers for all active voices.
