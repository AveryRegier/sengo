import type { ExpressionContext, ExpressionOperator } from './expressionOperator';

export class UnaryCompatibilityOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly operation: (value: unknown) => unknown,
  ) {}

  children(operand: unknown): unknown[] {
    return [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    return this.operation(context.evaluate(operand));
  }

  validate(): void {}
}

export function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
