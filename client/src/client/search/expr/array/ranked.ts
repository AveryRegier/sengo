import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { compareUnknown, isRecord } from './operator';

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
    return this.pick === 'top'
      ? sorted.slice(0, n)
      : sorted.slice(Math.max(0, sorted.length - n));
  }
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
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

export function createRankedExpressionOperator(
  name: string,
  pick: 'top' | 'bottom',
  multiple: boolean,
): ExpressionOperator {
  return new RankedExpressionOperator(name, pick, multiple);
}
