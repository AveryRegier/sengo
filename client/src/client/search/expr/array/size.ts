import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireUnaryOperand,
} from './operator';
import { bsonTypeName } from '../string/operator';

class SizeExpressionOperator extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$size';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    const value = evaluated(context, operand)[0];
    if (
      context.nested &&
      (value === null || value === undefined)
    ) {
      return undefined;
    }
    requireArray(
      value,
      17124,
      `The argument to $size must be an array, but was of type: ${bsonTypeName(value)}`,
    );
    return value.length;
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const sizeExpressionOperator = new SizeExpressionOperator();
