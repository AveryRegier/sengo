import { RoundingExpressionOperator } from './rounding';

function roundTiesToEven(
  scaledValue: number,
  value: number,
  place: number,
): number {
  const factor = 10 ** place;
  if (
    !Number.isFinite(value) ||
    !Number.isInteger(place) ||
    !Number.isFinite(factor) ||
    factor === 0
  ) {
    return roundScaledValue(scaledValue);
  }
  if (value === 0) return value;

  const bitsView = new DataView(new ArrayBuffer(8));
  bitsView.setFloat64(0, Math.abs(value));
  const bits = bitsView.getBigUint64(0);
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fractionBits = bits & ((1n << 52n) - 1n);
  const significand = exponentBits === 0
    ? fractionBits
    : fractionBits | (1n << 52n);
  const binaryExponent = exponentBits === 0
    ? -1074
    : exponentBits - 1023 - 52;
  let numerator = significand;
  let denominator = 1n;
  if (binaryExponent >= 0) {
    numerator <<= BigInt(binaryExponent);
  } else {
    denominator <<= BigInt(-binaryExponent);
  }
  if (place >= 0) {
    numerator *= 10n ** BigInt(place);
  } else {
    denominator *= 10n ** BigInt(-place);
  }

  let rounded = numerator / denominator;
  const remainder = numerator % denominator;
  const halfwayComparison = remainder * 2n - denominator;
  if (
    halfwayComparison > 0n ||
    (halfwayComparison === 0n && rounded % 2n !== 0n)
  ) {
    rounded += 1n;
  }
  const result = Number(rounded);
  return value < 0 ? -result : result;
}

function roundScaledValue(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
}

export const roundExpressionOperator = new RoundingExpressionOperator({
  name: '$round',
  round: roundTiesToEven,
});
