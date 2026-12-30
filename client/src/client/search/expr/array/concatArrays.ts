import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
} from './operator';

class ConcatArraysExpressionOperator extends ArrayExpressionOperator<unknown[]> {
  readonly name = '$concatArrays';

  protected childrenOf(operand: unknown[]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: unknown[],
    context: ExpressionContext,
  ): unknown {
    const values = evaluated(context, operand);
    if (values.some(value => value === null || value === undefined)) return null;
    const result: unknown[] = [];
    for (const value of values) {
      requireArray(value, 28664, '$concatArrays only supports arrays');
      result.push(...value);
    }
    return result;
  }

  protected normalize(operand: unknown): unknown[] {
    if (!Array.isArray(operand)) {
      return this.invalid(28667, '$concatArrays takes an array of operands');
    }
    return operand;
  }
}

export const concatArraysExpressionOperator =
  new ConcatArraysExpressionOperator();
