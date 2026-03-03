## Universal Oscillator Component

This component provides a band-limited, multi-mode signal source that responds to both local modulations and global engine timing.

### 1. Phase Logic & Synchronization
The oscillator maintains a persistent `privatePhase` (0.0 to 1.0) for each voice.

  *   **Free Running**: The `privatePhase` increments based strictly on the target frequency and `ctx.sampleRate`.

  *   **Clock Synced**: The component monitors `ctx.phase`. When the global phase wraps (e.g., `ctx.phase[i] < ctx.phase[i - 1]`), the `privatePhase` is reset to 0.0 or shifted to align with the musical grid.

### 2. Frequency and Phase Modulation

  *   **FM (Frequency Modulation)**: External `signal` inputs are added to the per-sample $dt$ (phase increment). This allows for exponential or linear FM.

  *   **PM (Phase Modulation)**: Modulation is added as a temporary offset to the `privatePhase` during the waveform lookup phase. This creates DX7-style synthesis without affecting the base frequency accumulator.

### 3. Waveforms & PolyBLEP Anti-Aliasing
The oscillator supports `Sine`, `Triangle`, `Saw`, `Pulse` (with PWM), and `Wavetable` modes.

  *   **PolyBLEP Integration**: The component optionally supports **Polynomial Band-Limited Step** (PolyBLEP) to eliminate aliasing. At every discontinuity (phase wrap or pulse edge), it applies a correction curve.

  *   **Dynamic Correction**: The PolyBLEP calculation must use the *modulated* $dt$ (frequency) for every sample. This ensures that even under extreme, high-frequency FM, the output remains free of Nyquist fold-back noise.

  *   **Wavetable**: In wavetable mode, the `privatePhase` acts as a lookup index into the table with linear interpolation between samples.