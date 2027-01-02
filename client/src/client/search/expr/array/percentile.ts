import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from './operator';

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

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function numericValues(value: unknown): number[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item): item is number => typeof item === 'number');
}

export const percentileExpressionOperator = new PercentileExpressionOperator();
