// FFT processor with Hanning window, overlapping buffers and dB output

import LUT from './LUT.js'


const notes = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


export default class FFT {
  constructor(size, hop = size / 2, smooth = 0.8, min = -100, max = 0) {
    this.size   = size
    this.hop    = hop
    this.smooth = smooth                     // Smoothing factor
    this.min    = min                        // dB floor
    this.max    = max                        // dB ceiling

    this.i      = 0
    this.stages = Math.log2(size)            // Stage count
    this.buf    = new Float32Array(size)     // Input buffer
    this.real   = new Float32Array(size)     // Real component
    this.imag   = new Float32Array(size)     // Imaginary component
    this.mag    = new Float32Array(size / 2) // Magnitude
    this.bitrev = new Int32Array(size)       // Bit-reversal map
    this.win    = new Float32Array(size)     // Window coefficients

    this.mag.fill(min) // Zero the output

    for (let i = 0; i < size; i++) {
      // Init bit-reversal table and window coefficients
      let rev = 0

      for (let j = 0; j < this.stages; j++)
        if (i & (1 << j)) rev |= 1 << (this.stages - 1 - j)

      this.bitrev[i] = rev
      this.win[i]    = 0.5 * (1 - Math.cos(2 * Math.PI * i / (size - 1)))
    }

    this.sin = new LUT(x => Math.sin(-2 * Math.PI * x), 0, 1, size)
    this.cos = new LUT(x => Math.cos(-2 * Math.PI * x), 0, 1, size)
  }


  // Fill internal buffer and trigger FFT when enough data is collected
  add(data) {
    for (let val of data) {
      this.buf[this.i++] = val
      if (this.i < this.size) continue

      this.run()
      this.buf.copyWithin(0, this.hop)
      this.i = this.size - this.hop
    }
  }


  // Execute in-place Cooley-Tukey FFT and calculate magnitude
  run() {
    this.fft(this.buf)

    // Convert to magnitude and logarithmic decibels
    for (let i = 0; i < this.size >> 1; i++) {
      let real = this.real[i]
      let imag = this.imag[i]
      let mag  = Math.sqrt(real * real + imag * imag) / this.size
      let db   = 20 * Math.log10(mag + 1e-9)

      // Clamp dB and apply exponential smoothing
      let clamp   = Math.max(this.min, Math.min(this.max, db))
      this.mag[i] = this.mag[i] * this.smooth + clamp * (1 - this.smooth)
    }
  }


  fft(frame, window = true) {
    // Hanning window input and reorder by bit-reversed indices
    for (let i = 0; i < this.size; i++) {
      const index  = this.bitrev[i]
      const samp   = (index < frame.length) ? frame[index] : 0
      this.real[i] = samp * (window ? this.win[index] : 1)
      this.imag[i] = 0
    }

    // Forward FFT
    this.butterfly(false)
  }


  ifft(real, imag) {
    // Reorder by bit-reversed indices
    for (let i = 0; i < this.size; i++) {
      let index    = this.bitrev[i]
      this.real[i] = real[index]
      this.imag[i] = imag[index]
    }

    // Inverse FFT
    this.butterfly(true)

    // Normalize
    for (let i = 0; i < this.size; i++) {
      this.real[i] /= this.size
      this.imag[i] /= this.size
    }
  }


  // Optimized butterfly execution with optional inversion for IFFT
  butterfly(inverse = false) {
    for (let s = 2; s <= this.size; s <<= 1) {
      let step = 1 / s // For trig lookup

      for (let j = 0; j < this.size; j += s)
        for (let k = 0; k < s >> 1; k++) {
          let wReal = this.cos.get(k * step) // Phase real
          let wImag = this.sin.get(k * step) * (inverse ? -1 : 1) // Phase imag
          let off   = j + k + (s >> 1)       // Offset
          let tReal = this.real[off] * wReal - this.imag[off] * wImag // Temp
          let tImag = this.real[off] * wImag + this.imag[off] * wReal // Temp

          this.real[off]    = this.real[j + k] - tReal
          this.imag[off]    = this.imag[j + k] - tImag
          this.real[j + k] += tReal
          this.imag[j + k] += tImag
        }
    }
  }


  // Compute autocorrelation via Wiener-Khinchin theorem
  getAutocorrelation(frame) {
    this.fft(frame, false)

    // Power spectrum: mag squared into temp arrays
    let tmpReal = new Float32Array(this.size)
    let tmpImag = new Float32Array(this.size)

    for (let i = 0; i < this.size; i++) {
      let real = this.real[i]
      let imag = this.imag[i]
      tmpReal[i]  = real * real + imag * imag
      tmpImag[i]  = 0
    }

    // Inverse FFT to get r(tau)
    this.ifft(tmpReal, tmpImag)

    return this.real
  }


  getRMSEnergy() {
    let s = 0
    for (let v of this.buf) s += v * v
    return Math.sqrt(s / this.size)
  }


  // Map a specific bin index to its center frequency in Hz
  getFreq(i, rate) {return i * rate / this.size}


  getPeak(rate, low = 0, high = rate / 2, thresh = -60) {
    let max = -1
    let l   = Math.max(0, Math.floor(low * this.size / rate))
    let h   = Math.min(this.size / 2 - 1, Math.floor(high * this.size / rate))

    // Find peak
    for (let i = l; i <= h; i++)
      if (max < 0 || this.mag[max] < this.mag[i]) max = i

    if (max < 0 || this.mag[max] < thresh) return null

    // Parabolic interpolation
    if (l < max && max < h) {
      let magA = this.mag[max - 1]
      let magB = this.mag[max]
      let magC = this.mag[max + 1]
      let off  = 0.5 * (magA - magC) / (magA - 2 * magB + magC)

      return (max + off) * rate / this.size
    }

    return max * rate / this.size
  }


  getNote(hz) {
    if (!hz) return null

    let semi = 12 * (Math.log2(hz / 440)) + 69
    let midi = Math.round(semi)

    return {
      name: notes[midi % 12] + (Math.floor(midi / 12) - 1),
      midi, cents: Math.round((semi - midi) * 100)
    }
  }


  // Accessor for the most recent magnitude spectrum
  get bins() {return this.mag}


  static test() {
    const size = 2048
    const rate = 44100 // Hz
    const freq = 440   // A4 note
    const fft  = new FFT(size, size / 2, 0) // No smoothing

    // Generate sine wave data
    const data = new Float32Array(size)
    for (let i = 0; i < size; i++)
      data[i] = Math.sin(2 * Math.PI * freq * i / rate)

    fft.add(data)

    const peak = fft.getPeak(rate)
    const note = fft.getNote(peak)
    const rms  = fft.getRMSEnergy()

    // Output
    console.log(`Target: ${freq}Hz`)
    console.log(`Detected: ${peak.toFixed(2)}Hz`)
    console.log(`Note: ${note.name} (MIDI: ${note.midi} Cents: ${note.cents})`)
    console.log(`RMS Energy: ${rms.toFixed(4)}`)
  }
}
