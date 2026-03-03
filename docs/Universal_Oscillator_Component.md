# Universal Oscillator Component

This component provides signal source that responds to both local modulation inputs and global engine timing.  The oscillator maintains a internal phase (0.0 to 1.0) for each voice.  Avoids phase jitter by following global phase.  Supports frequencies from 0.01Hz to 32kHz.

Features:

  - Free running mode, internal phase only
  - Tempo synced mode, aligns with global `ctx.phase` signal
  - Trigger signal, edge detect causes internal phase realignment
  - Bipolar or unipolar, set by external `scalar`
  - Left/right channel phase offset input [-1, 1]
  - Modes: `sine`, `triangle`, `saw`, `pulse` (with PWM) and `wavetable`
  - FM: Add `signal` input per-sample.  Allow for exponential or linear FM
  - PM: Modulation offsets internal phase
  - PolyBLEP: When enabled, eliminates aliasing and fold-back noise
  - Wavetable: Interpolates signal from lookup table