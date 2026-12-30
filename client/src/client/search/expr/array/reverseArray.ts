import type { ExpressionContext } from '../expressionOperator';
import { bsonTypeName } from '../string/operator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireUnaryOperand,
} from './operator';

class ReverseArrayExpressionOperator extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$reverseArray';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    const value = evaluated(context, operand)[0];
    if (value === null || value === undefined) return null;
    requireArray(
      value,
      34435,
      `$reverseArray input must be an array, but was of type: ${bsonTypeName(value)}`,
    );
    return [...value].reverse();
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const reverseArrayExpressionOperator =
  new ReverseArrayExpressionOperator();
