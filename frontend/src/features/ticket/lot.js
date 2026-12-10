// A quantity as the venue will actually take it.
//
// Every venue trades in whole lots, a step of the base asset, and a
// size that does not land on the step is trimmed by the exchange rather than
// refused. So it is floored here, in the one place, and what the terminal shows
// is what will be sent. Rounding up would show a size the venue then trims,
// leaving every figure derived from it disagreeing with the fill.
//
// The epsilon is for the division rather than the size: 0.002 / 0.001 is
// 2.0000000000000004 in binary floating point, and a floor without it answers
// one lot where two were asked for.
export function toLot(qty, step) {
  if (!(step > 0) || !(qty > 0)) return qty
  return Math.floor(qty / step + 1e-9) * step
}

// Whether two sizes are the same order.
//
// Anything inside half a lot of each other is, because the venue cannot hold
// the difference. This is the check that stops an amendment being sent that the
// exchange answers with "no need to modify the order", which is true, and is
// not something to put in front of somebody who has just typed a new size.
export function sameLot(a, b, step) {
  if (!(step > 0)) return a === b
  return Math.abs(a - b) < step / 2
}
