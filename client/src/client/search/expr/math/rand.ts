import type { ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';

export const randExpressionOperator: ExpressionOperator = {
  name: '$rand',
  children(operand: unknown): unknown[] {
    this.validate(operand);
    return [];
  },
  validate(operand: unknown): void {
    if (!isRecord(operand)) {
      throw expressionError(10065, '$rand expected an object');
    }
    if (Object.keys(operand).length !== 0) {
      throw expressionError(3040501, '$rand does not currently accept arguments');
    }
  },
  evaluate(operand: unknown): unknown {
    this.validate(operand);
    return Math.random();
  },
};
