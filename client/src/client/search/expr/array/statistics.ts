import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { compareUnknown, isRecord } from './operator';

class AggregateExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly kind: 'avg' | 'min' | 'max' | 'stdDevPop' | 'stdDevSamp',
  ) {}

  children(operand: unknown): unknown[] {
    return Array.isArray(operand) ? operand : [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const values = Array.isArray(operand)
      ? operand.map(value => context.evaluate(value))
      : valuesFromSingle(context.evaluate(operand));
    if (this.kind === 'avg') {
      const numbers = values.filter(isNumber);
      return numbers.length === 0
        ? null
        : numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    }
    if (this.kind === 'min' || this.kind === 'max') {
      const candidates = values.filter(value => value != null);
      if (candidates.length === 0) return null;
      return candidates.reduce((selected, value) =>
        compareUnknown(value, selected) * (this.kind === 'min' ? 1 : -1) < 0
          ? value
          : selected,
      );
    }
    const numbers = values.filter(isNumber);
    const required = this.kind === 'stdDevPop' ? 1 : 2;
    if (numbers.length < required) return null;
    const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    const variance = numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
      (this.kind === 'stdDevPop' ? numbers.length : numbers.length - 1);
    return Math.sqrt(variance);
  }

  validate(): void {}
}

function valuesFromSingle(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

export const avgExpressionOperator = new AggregateExpressionOperator('$avg', 'avg');
export const minExpressionOperator = new AggregateExpressionOperator('$min', 'min');
export const maxExpressionOperator = new AggregateExpressionOperator('$max', 'max');
export const stdDevPopExpressionOperator =
  new AggregateExpressionOperator('$stdDevPop', 'stdDevPop');
export const stdDevSampExpressionOperator =
  new AggregateExpressionOperator('$stdDevSamp', 'stdDevSamp');

class MedianExpressionOperator implements ExpressionOperator {
  readonly name = '$median';

  children(operand: unknown): unknown[] {
    return isRecord(operand) ? [operand.input, operand.method] : [];
  }

  validate(operand: unknown): void {
    if (!isRecord(operand)) {
      throw expressionError(40414, '$median requires an object argument');
    }
    if (!hasOwn(operand, 'method')) {
      throw expressionError(40414, "$median missing required field 'method'");
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as Record<string, unknown>;
    const values = numericValues(context.evaluate(args.input));
    if (values.length === 0) return null;
    values.sort((left, right) => left - right);
    return values[Math.floor((values.length - 1) / 2)];
  }
}

class PercentileExpressionOperator implements ExpressionOperator {
  readonly name = '$percentile';

  children(operand: unknown): unknown[] {
    return isRecord(operand)
      ? [operand.input, operand.p, operand.method]
      : [];
  }

  validate(operand: unknown): void {
    if (!isRecord(operand)) {
      throw expressionError(7750300, '$percentile requires an object argument');
    }
    if (!hasOwn(operand, 'input') || !hasOwn(operand, 'p')) {
      throw expressionError(7750301, '$percentile requires input and p');
    }
    if (!Array.isArray(operand.p) || !operand.p.every(
      value => typeof value === 'number' && value >= 0 && value <= 1,
    )) {
      throw expressionError(7750303, 'p must be an array of numbers in [0, 1]');
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as Record<string, unknown>;
    const values = numericValues(context.evaluate(args.input));
    values.sort((left, right) => left - right);
    const percentiles = context.evaluate(args.p) as number[];
    return percentiles.map(percentile => {
      if (values.length === 0) return null;
      const position = percentile * (values.length - 1);
      const lower = Math.floor(position);
      const upper = Math.ceil(position);
      return values[lower] + (values[upper] - values[lower]) * (position - lower);
    });
  }
}

function numericValues(value: unknown): number[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter(isNumber);
}

export const medianExpressionOperator = new MedianExpressionOperator();
export const percentileExpressionOperator = new PercentileExpressionOperator();

type NOperand = { input: unknown; n: unknown };

class ExtremesNExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly direction: 1 | -1,
  ) {}

  children(operand: unknown): unknown[] {
    return isRecord(operand) ? [operand.input, operand.n] : [];
  }

  validate(operand: unknown): void {
    if (!isRecord(operand) || !hasOwn(operand, 'input') || !hasOwn(operand, 'n')) {
      throw expressionError(5788200, `${this.name} requires input and n`);
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as NOperand;
    const [input, n] = [args.input, args.n].map(value => context.evaluate(value));
    if (!Array.isArray(input)) {
      throw expressionError(5788200, 'Input must be an array');
    }
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw expressionError(5788201, "'n' must be a non-negative integer");
    }
    return input
      .filter(value => value != null)
      .sort((left, right) => compareUnknown(left, right) * this.direction)
      .slice(0, n);
  }
}

export const minNExpressionOperator = new ExtremesNExpressionOperator('$minN', 1);
export const maxNExpressionOperator = new ExtremesNExpressionOperator('$maxN', -1);

type RankedOperand = {
  input: unknown;
  sortBy: unknown;
  n?: unknown;
};

class RankedExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly pick: 'top' | 'bottom',
    private readonly multiple: boolean,
  ) {}

  children(operand: unknown): unknown[] {
    return isRecord(operand)
      ? [operand.input, operand.sortBy, ...(hasOwn(operand, 'n') ? [operand.n] : [])]
      : [];
  }

  validate(operand: unknown): void {
    if (!isRecord(operand) || !hasOwn(operand, 'input') || !hasOwn(operand, 'sortBy')) {
      throw expressionError(721217, `${this.name} requires input and sortBy`);
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as RankedOperand;
    const input = context.evaluate(args.input);
    const sortBy = context.evaluate(args.sortBy);
    if (!Array.isArray(input)) {
      throw expressionError(721217, `${this.name} input must be an array`);
    }
    const n = this.multiple ? context.evaluate(args.n) : 1;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw expressionError(5788201, "'n' must be a non-negative integer");
    }
    const sorted = [...input].sort((left, right) =>
      compareBySort(left, right, sortBy),
    );
    if (!this.multiple) {
      return sorted.length === 0 ? null : sorted[this.pick === 'top' ? 0 : sorted.length - 1];
    }
    const selection = this.pick === 'top'
      ? sorted.slice(0, n)
      : sorted.slice(Math.max(0, sorted.length - n));
    return selection;
  }
}

function compareBySort(left: unknown, right: unknown, sortBy: unknown): number {
  if (typeof sortBy === 'number') {
    return compareUnknown(left, right) * Math.sign(sortBy || 1);
  }
  if (!isRecord(sortBy)) return compareUnknown(left, right);
  for (const [field, rawDirection] of Object.entries(sortBy)) {
    const direction = typeof rawDirection === 'number' && rawDirection < 0 ? -1 : 1;
    const leftValue = isRecord(left) ? left[field] : undefined;
    const rightValue = isRecord(right) ? right[field] : undefined;
    const comparison = compareUnknown(leftValue, rightValue) * direction;
    if (comparison !== 0) return comparison;
  }
  return 0;
}

export const topExpressionOperator = new RankedExpressionOperator('$top', 'top', false);
export const bottomExpressionOperator =
  new RankedExpressionOperator('$bottom', 'bottom', false);
export const topNExpressionOperator = new RankedExpressionOperator('$topN', 'top', true);
export const bottomNExpressionOperator =
  new RankedExpressionOperator('$bottomN', 'bottom', true);

export const statisticsExpressionOperators: Record<string, ExpressionOperator> = {
  $avg: avgExpressionOperator,
  $min: minExpressionOperator,
  $max: maxExpressionOperator,
  $stdDevPop: stdDevPopExpressionOperator,
  $stdDevSamp: stdDevSampExpressionOperator,
  $median: medianExpressionOperator,
  $percentile: percentileExpressionOperator,
  $minN: minNExpressionOperator,
  $maxN: maxNExpressionOperator,
  $top: topExpressionOperator,
  $bottom: bottomExpressionOperator,
  $topN: topNExpressionOperator,
  $bottomN: bottomNExpressionOperator,
};
