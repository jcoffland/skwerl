// Wavetable unison lane stack, four lanes at a time.  Built by
// tools/BuildWasm.sh; loaded through algo/WaveKernel.js.
//
// Reads a Farrow bank -- the interpolator's polynomial coefficients per table
// position, interleaved c0..c3 (see algo/WaveTable.js).  Each lane's read is
// therefore ONE v128 load; four of them plus a 4x4 transpose give the
// coefficients for four lanes, and the polynomial then runs four-wide.  That
// is the whole reason this is worth doing in SIMD: the direct interpolator
// needs four scattered taps per lane, and WASM has no gather.
//
// Phase is Q0.32 fixed point.  The cycle wrap becomes an integer overflow, the
// table position a shift, and no f64 appears anywhere.  32 bits leaves 21 for
// the sub-sample fraction at L=2048, against f32's 13 -- f32 phase would be
// audibly coarse, which is why the obvious version does not work.
//
// One instance per Wavetable component: the bank lives in this module's memory
// for the component's lifetime, so a block costs no copying.

#include <wasm_simd128.h>

#define BLOCK 128       // must match _BLOCK_
#define MAXL  64       // Wavetable.js MAX, rounded up to a multiple of 4
#define MAXW  4096      // largest frame size handled; JS falls back past this

// The Farrow pyramid: levels sum to 2*size positions, four coefficients each
static float    bank[MAXW * 8];

static unsigned phase[MAXL];      // Q0.32, per lane, carried across blocks
static unsigned offq[MAXL];       // Q0.32 phase spread
static float    ratio[MAXL];      // detune, as a phase-increment multiplier
static float    gainL[MAXL], gainR[MAXL];
static float    fade[MAXL];       // level crossfade weight, 0 when unused

static float    psum[BLOCK];      // phase increments, summed through sample s
static unsigned pq[BLOCK];        // restart phase, Q0.32
static unsigned char rst[BLOCK];

static float    accL[BLOCK * 4], accR[BLOCK * 4];   // four partial sums
static float    outL[BLOCK], outR[BLOCK];

float    *p_bank(void)  {return bank;}
unsigned *p_phase(void) {return phase;}
unsigned *p_offq(void)  {return offq;}
float    *p_ratio(void) {return ratio;}
float    *p_gainL(void) {return gainL;}
float    *p_gainR(void) {return gainR;}
float    *p_fade(void)  {return fade;}
float    *p_psum(void)  {return psum;}
unsigned *p_pq(void)    {return pq;}
unsigned char *p_rst(void) {return rst;}
float    *p_outL(void)  {return outL;}
float    *p_outR(void)  {return outR;}


// Freestanding: clang lowers a fill loop to memset, which -nostdlib has no
// definition for.  One is provided rather than fought with.
void *memset(void *d, int c, unsigned long n)
{
  unsigned char *p = d;
  while (n--) *p++ = (unsigned char)c;
  return d;
}


// Four lanes' coefficients, gathered and transposed out of the interleaved
// bank.  Each load takes one lane's c0..c3; the shuffles turn four rows into
// four columns.
static inline void gather4(const float *b, v128_t pos, unsigned shift,
  v128_t *C0, v128_t *C1, v128_t *C2, v128_t *C3)
{
  v128_t j  = wasm_u32x4_shr(pos, shift);
  v128_t r0 = wasm_v128_load(b + wasm_u32x4_extract_lane(j, 0) * 4);
  v128_t r1 = wasm_v128_load(b + wasm_u32x4_extract_lane(j, 1) * 4);
  v128_t r2 = wasm_v128_load(b + wasm_u32x4_extract_lane(j, 2) * 4);
  v128_t r3 = wasm_v128_load(b + wasm_u32x4_extract_lane(j, 3) * 4);

  v128_t t0 = wasm_i32x4_shuffle(r0, r1, 0, 4, 1, 5);
  v128_t t1 = wasm_i32x4_shuffle(r2, r3, 0, 4, 1, 5);
  v128_t t2 = wasm_i32x4_shuffle(r0, r1, 2, 6, 3, 7);
  v128_t t3 = wasm_i32x4_shuffle(r2, r3, 2, 6, 3, 7);

  *C0 = wasm_i32x4_shuffle(t0, t1, 0, 1, 4, 5);
  *C1 = wasm_i32x4_shuffle(t0, t1, 2, 3, 6, 7);
  *C2 = wasm_i32x4_shuffle(t2, t3, 0, 1, 4, 5);
  *C3 = wasm_i32x4_shuffle(t2, t3, 2, 3, 6, 7);
}


// The sub-position within the cell, less the half sample the interpolator is
// centred on: the phase bits below the table index, scaled back to 0..1.
static inline v128_t zof(v128_t pos, unsigned shift)
{
  v128_t frac = wasm_i32x4_shl(pos, 32 - shift);

  return wasm_f32x4_sub(wasm_f32x4_mul(wasm_f32x4_convert_u32x4(frac),
    wasm_f32x4_splat(2.3283064365386963e-10f)), wasm_f32x4_splat(0.5f));
}


static inline v128_t horner(v128_t C0, v128_t C1, v128_t C2, v128_t C3, v128_t z)
{
  v128_t v = wasm_f32x4_add(wasm_f32x4_mul(C3, z), C2);
  v = wasm_f32x4_add(wasm_f32x4_mul(v, z), C1);
  return wasm_f32x4_add(wasm_f32x4_mul(v, z), C0);
}


void reset(void)
{
  const v128_t z = wasm_f32x4_splat(0.0f);

  for (int s = 0; s < BLOCK; s++) {
    wasm_v128_store(accL + s * 4, z);
    wasm_v128_store(accR + s * 4, z);
  }
}


// `n` lanes -- a multiple of 4, padded with zero gains -- sharing one
// band-limited level, whose bank starts at element `off0` and whose position
// is the phase shifted right by `shift0`.  When `faded`, the next level is
// read from `off1` as well and blended per lane.  Accumulates, so a caller
// with several level groups resets once, calls once per group, and finishes.
void lanes(int n, unsigned off0, unsigned off1, unsigned shift0, int faded)
{
  const float *b0 = bank + off0;
  const float *b1 = bank + off1;
  const v128_t one   = wasm_f32x4_splat(1.0f);
  const v128_t scale = wasm_f32x4_splat(4294967296.0f);
  const v128_t half  = wasm_f32x4_splat(0.5f);

  for (int u = 0; u < n; u += 4) {
    v128_t base = wasm_v128_load(phase + u);   // phase at the last restart
    v128_t ph   = base;
    v128_t of   = wasm_v128_load(offq + u);
    v128_t rt   = wasm_v128_load(ratio + u);
    v128_t g1   = wasm_v128_load(gainL + u);
    v128_t g2   = wasm_v128_load(gainR + u);
    v128_t w1   = wasm_v128_load(fade + u);
    v128_t w0   = wasm_f32x4_sub(one, w1);
    float  from = 0.0f;                        // psum at the last restart

    for (int s = 0; s < BLOCK; s++) {
      if (rst[s]) {
        base = wasm_u32x4_splat(pq[s]);
        from = psum[s];
        ph   = base;

      } else {
        // Phase from the restart point rather than from the previous sample.
        // Accumulating would round the increment to f32 every sample, and
        // since that rounding is the same each time for a steady note it is a
        // fixed frequency error per lane whose phase cost grows without bound.
        // Summed increments arrive already in f64, so the error here is a
        // property of the block, not of how long the note has been held.
        v128_t d = wasm_f32x4_mul(wasm_f32x4_splat(psum[s] - from), rt);

        // Modulo one cycle: a detuned lane can pass a whole cycle inside a
        // block, and the conversion below saturates rather than wrapping.
        d = wasm_f32x4_sub(d,
          wasm_f32x4_convert_i32x4(wasm_i32x4_trunc_sat_f32x4(d)));

        ph = wasm_i32x4_add(base, wasm_u32x4_trunc_sat_f32x4(
          wasm_f32x4_add(wasm_f32x4_mul(d, scale), half)));
      }

      v128_t pos = wasm_i32x4_add(ph, of);
      v128_t C0, C1, C2, C3;

      gather4(b0, pos, shift0, &C0, &C1, &C2, &C3);
      v128_t v = horner(C0, C1, C2, C3, zof(pos, shift0));

      if (faded) {
        gather4(b1, pos, shift0 + 1, &C0, &C1, &C2, &C3);
        v128_t v1 = horner(C0, C1, C2, C3, zof(pos, shift0 + 1));
        v = wasm_f32x4_add(wasm_f32x4_mul(v, w0), wasm_f32x4_mul(v1, w1));
      }

      wasm_v128_store(accL + s * 4, wasm_f32x4_add(
        wasm_v128_load(accL + s * 4), wasm_f32x4_mul(v, g1)));
      wasm_v128_store(accR + s * 4, wasm_f32x4_add(
        wasm_v128_load(accR + s * 4), wasm_f32x4_mul(v, g2)));
    }

    wasm_v128_store(phase + u, ph);
  }
}


// Fold the four partial sums into the output buffers
void finish(void)
{
  for (int s = 0; s < BLOCK; s++) {
    v128_t a = wasm_v128_load(accL + s * 4);
    v128_t b = wasm_v128_load(accR + s * 4);

    a = wasm_f32x4_add(a, wasm_i32x4_shuffle(a, a, 2, 3, 0, 1));
    b = wasm_f32x4_add(b, wasm_i32x4_shuffle(b, b, 2, 3, 0, 1));

    outL[s] = wasm_f32x4_extract_lane(a, 0) + wasm_f32x4_extract_lane(a, 1);
    outR[s] = wasm_f32x4_extract_lane(b, 0) + wasm_f32x4_extract_lane(b, 1);
  }
}
