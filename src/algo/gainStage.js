import {dbToLevel} from './util.js'

// An output gain in dB, smoothed, applied in place.  Shared by everything that
// puts one after a filter -- Filter SVF's `trim` and the EQ's -- so the two
// smooth to the same place and are skipped on the same terms.

const BUF = new Float32Array(_BLOCK_)


// A port smoothed across the block into `dst`, carrying on from `was`, and
// where it ended up.  A value change STEPS the port -- one value into every
// voice, constant by construction (see BufferEngine) -- so anything read
// outside the filters, which smooth their own parameters, clicks without this.
export function ramp(dst, was, buf, constant, sm) {
  for (let s = 0; s < _BLOCK_; s++) {
    was += ((constant ? buf[0] : buf[s]) - was) * sm
    dst[s] = was
  }

  return was
}


// `dbA` in dB against `out`, in place.  Skipped while it is flat at 0dB, which
// is the default and has to cost nothing -- and the skip is exact either way,
// since a multiply by 1 is.
export function trim(out, was, dbA, constant, sm) {
  was = ramp(BUF, was, dbA, constant, sm)

  for (let s = 0; s < _BLOCK_; s++)
    if (BUF[s]) {
      for (let ch = 0; ch < _CHS_; ch++) {
        const o = out[ch]
        for (let i = 0; i < _BLOCK_; i++) o[i] *= dbToLevel(BUF[i])
      }

      break
    }

  return was
}
