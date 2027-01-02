import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';

type StringArguments = unknown[];

export abstract class StringArgumentsOperator implements ExpressionOperator {
  abstract readonly name: string;

  children(operand: unknown): unknown[] {
    return this.arguments(operand);
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    return this.evaluateArguments(this.arguments(operand), context);
  }

  validate(operand: unknown): void {
    this.arguments(operand);
  }

  protected abstract evaluateArguments(
    args: StringArguments,
    context: ExpressionContext,
  ): unknown;

  protected arguments(operand: unknown): StringArguments {
    if (!Array.isArray(operand) || operand.length < 2 || operand.length > 4) {
      throw expressionError(16020, `Expression ${this.name} takes 2 to 4 arguments`);
    }
    return operand;
  }
}

export function byteIndex(value: unknown, code: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw expressionError(code, 'index must be a non-negative integer');
  }
  return value;
}

export function isUtf8Boundary(bytes: Buffer, index: number): boolean {
  if (index <= 0 || index >= bytes.length) return true;
  return (bytes[index] & 0xc0) !== 0x80;
}
