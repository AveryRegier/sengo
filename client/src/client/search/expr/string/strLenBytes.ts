import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { requireString } from './operator';

class StrLenBytesExpressionOperator implements ExpressionOperator {
  readonly name = '$strLenBytes';

  children(operand: unknown): unknown[] {
    return [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const value = context.evaluate(operand);
    requireString(value, this.name, 34473);
    return Buffer.byteLength(value, 'utf8');
  }

  validate(): void {}
}

export const strLenBytesExpressionOperator = new StrLenBytesExpressionOperator();
