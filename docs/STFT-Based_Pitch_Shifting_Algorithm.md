# STFT-Based Pitch Shifting Algorithm

The algorithm works by transforming audio into a frequency-domain representation, manipulating the frequency content to shift pitch, then transforming back to audio. It operates on overlapping frames of the signal.

## 1. Analysis: Forward STFT

Break the input signal into overlapping frames and convert each to the frequency domain.

- Divide the signal into overlapping frames using a sliding window. The overlap is determined by the hop size (the number of samples between consecutive frame starts).
- Apply a Hann window to each frame: `w(n) = 0.5 - 0.5 * cos(2πn / N)` where N is the frame size.
- Compute the real FFT of each windowed frame using the `forward` normalization convention (i.e., divide by N). This gives you complex-valued spectra with N/2 + 1 frequency bins per frame.

## 2. Phase Vocoder Encoding

Convert raw STFT magnitude/phase into a more meaningful magnitude/frequency representation, which is what makes pitch manipulation possible without phase artifacts.

For each frame `m` and each frequency bin `i`:

- Extract the magnitude (`|bin|`) and phase angle (`arg(bin)`) from the complex FFT output.
- Compute the phase difference between this frame and the previous frame: `delta = current_phase[i] - previous_phase[i]`. Maintain a buffer of the previous frame's phases, initialized to zero.
- Calculate the expected phase increment per hop for bin `i`: `expected = i * (2π * hopsize / framesize)`.
- Find the deviation from the expected increment, wrapped to [-π, π]: `deviation = wrap(delta - expected) / expected_per_bin`, where `wrap(x) = ((x + π) mod 2π) - π` and `expected_per_bin = 2π * hopsize / framesize`.
- The true instantaneous frequency for this bin is: `freq[i] = (i + deviation) * (samplerate / framesize)`.
- Store each frame as a complex number where the real part is the magnitude and the imaginary part is the instantaneous frequency.

## 3. Pitch Shifting

Resample the magnitude/frequency representation to shift the pitch. This supports multiple simultaneous pitch factors (for chords), which are then merged.

For each pitch factor:

- Resample the magnitude spectrum by the factor using linear interpolation. For a factor of 2.0 (one octave up), bin `i` in the output gets its value from position `i / factor` in the input, interpolated between neighbors. The output array has the same number of bins as the input.
- Resample the frequency spectrum the same way, then **multiply the interpolated frequencies by the factor**. This corrects the frequencies to reflect the actual shifted pitch.
- Zero out any magnitudes whose corresponding frequencies fall outside the valid range (below 0 Hz or at/above the Nyquist frequency, samplerate / 2).

If multiple factors were provided, merge them by picking, for each bin, the factor that produced the highest magnitude. Use an argmax across the stacked magnitude arrays, then select the corresponding magnitudes and frequencies.

## 4. Phase Vocoder Decoding

Convert the magnitude/frequency representation back to complex STFT frames suitable for inverse FFT.

For each frame `m` and each frequency bin `i`:

- Extract the magnitude (real part) and instantaneous frequency (imaginary part).
- Reverse the frequency-to-deviation calculation: `deviation = (freq[i] - i * (samplerate / framesize)) / (samplerate / framesize)`.
- Compute the phase increment: `phase_delta = (i + deviation) * (2π * hopsize / framesize)`.
- Accumulate into a running phase buffer (initialized to zero): `phase_buffer += phase_delta`.
- Reconstruct the complex bin: `magnitude * exp(j * phase_buffer)`.

## 5. Synthesis: Inverse STFT

Convert the modified frequency-domain frames back into a time-domain signal using overlap-add.

- Compute the inverse real FFT of each frame (using the matching `forward` normalization).
- Apply a synthesis window scaled by `hopsize / sum(analysis_window * synthesis_window)` to ensure perfect reconstruction under overlap-add.
- Allocate a zero-filled output buffer long enough to hold all frames.
- For each frame, add the windowed time-domain samples into the output buffer at the position determined by the frame index times the hop size.
- The resulting buffer is the pitch-shifted signal.

## Key Parameters

- **Frame size**: Controls frequency resolution vs. time resolution. Typical values are 1024–4096 samples.
- **Hop size**: The step between frames. Smaller hops give better quality but cost more computation. Common choice is framesize / 4.
- **Pitch factor(s)**: Values > 1 shift up, < 1 shift down. Multiple factors can be given simultaneously to produce harmonies.