# Minimal Modular Audio Engine

A UI-less modular audio engine for the web built with Web Audio API and 
AudioWorklets.

## Architecture

### Core Principles

- **Separation of concerns**: Audio processing runs in AudioWorklet, UI runs 
  in main thread
- **Pull-based execution**: AudioSink initiates graph traversal each block
- **No dynamic allocation**: All buffers pre-allocated before process() calls
- **Deterministic**: Same inputs always produce same outputs
- **Signal types**: Audio (stereo, 2x Float32Array[128]) and Control (mono, 
  Float32Array[128])

### Components

All components implement:
- `inputs`: Named inputs with kind "audio" or "control"
- `outputs`: Named outputs with kind "audio" or "control"
- `process(inputs, outputs, context)`: Per-block processing

#### MidiSource
- Outputs: frequency (control), gate (control)
- Receives MIDI note on/off events
- Monophonic, last-note-wins

#### PhaseSource
- Inputs: frequency (control)
- Outputs: phase (control, 0..1 ramp)
- Phase accumulator with wrapping

#### SineOscillator
- Inputs: phase (control)
- Outputs: audio (stereo)
- Converts phase to sine wave

#### ADSREnvelope
- Inputs: audio (stereo), gate (control), attack/decay/sustain/release 
  (control)
- Outputs: audio (stereo)
- Classic ADSR envelope applied to audio

#### AudioSink
- Inputs: audio (stereo)
- Initiates graph execution

#### ConstantSource
- Outputs: value (control)
- Provides constant control values

## Files

- `audio-worklet-processor.js`: AudioWorklet processor and component 
  implementations
- `audio-engine.js`: Main thread engine controller
- `graph-loader.js`: JSON graph loader and processor
- `example-graph.json`: Example patch connecting MIDI → Phase → Sine → 
  Envelope → Sink
- `index.html`: Minimal Vue 3 app with play/kill button and MIDI simulator

## Usage

1. Serve files from a local web server (required for AudioWorklet):
   ```
   python -m http.server 8000
   ```

2. Open `http://localhost:8000` in browser

3. Click PLAY to start the engine

4. Click the note buttons to trigger MIDI events

5. Click KILL to stop the engine

## Graph Format

```json
{
  "components": [
    {
      "id": "unique_id",
      "type": "ComponentType",
      "parameters": { ... }
    }
  ],
  "connections": [
    {
      "from": { "component": "source_id", "output": "output_name" },
      "to": { "component": "dest_id", "input": "input_name" }
    }
  ],
  "constants": {
    "param_name": value
  }
}
```

Constants are automatically converted to ConstantSource components and 
connected.

## Constraints

- Block size: 128 samples
- Sample rate: AudioContext default (typically 48kHz)
- No cycle detection (undefined behavior)
- Monophonic MIDI (one note at a time)
- No dynamic memory allocation in audio thread
- All signals are buffers (no scalar values at runtime)

## Extension Points

To add new components:

1. Add class to `audio-worklet-processor.js`
2. Define `inputs` and `outputs` in constructor
3. Implement `process(inputs, outputs, context)`
4. Add to `componentRegistry`

Remember: No allocations in `process()`!
