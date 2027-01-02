import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';

export abstract class AggregateExpressionOperator implements ExpressionOperator {
  constructor(readonly name: string) {}

  children(operand: unknown): unknown[] {
    return Array.isArray(operand) ? operand : [operand];
  }

  protected values(operand: unknown, context: ExpressionContext): unknown[] {
    if (Array.isArray(operand)) {
      return operand.map(value => context.evaluate(value));
    }
    const evaluated = context.evaluate(operand);
    return Array.isArray(evaluated) ? evaluated : [evaluated];
  }

  validate(): void {}

  abstract evaluate(operand: unknown, context: ExpressionContext): unknown;
}

export function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

export function standardDeviation(numbers: number[], divisor: number): number {
  const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  const variance = numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) / divisor;
  return Math.sqrt(variance);
}
