One arithmetic operation, sample by sample, on two operands.

Arithmetic on control signals is what it is for: an LFO offset, an
envelope inverted.  With `x` it is also a VCA: an audio pair times a
mono envelope comes out a pair.  Gain Pan is better where the multiply
IS a level.

Set `op` first: it decides whether `y` is read at all.

## input.x

The left operand, and the only one the one-operand ops read.  Unwired,
**0**.

## input.y

The right operand.  Twenty-two of the thirty-one ops ignore it, but it
still shapes the output: audio wired here makes the result audio even
under `abs`.  Unwired, **0** -- under `÷`, a divide by zero.

## input.op

Which operation, and how many operands:

- `+` `-` `x` `÷` `min` `max` -- both
- `pow` -- `x` to the power of `y`
- `log` -- the log of `x` to base `y`
- `atan2` -- the angle whose tangent is `x`/`y`
- `neg` `abs` `sign` `sqrt` `cbrt` `ln` `log2` `log10` `exp` `expm1` -- `x`
- `sin` `cos` `tan` `asin` `acos` `atan` -- `x`, in radians
- `sinh` `cosh` `tanh` `asinh` `acosh` `atanh` -- `x`

## output.signal

The wider of the two operands' shapes: audio over signal over scalar, a
signal with nothing wired.

A non-finite result -- **1÷0**, `sqrt` of a negative -- is dropped and
the port holds what it last had.  A divide by zero that goes on loops
the last **128** samples: a **375Hz** buzz at 48kHz.
