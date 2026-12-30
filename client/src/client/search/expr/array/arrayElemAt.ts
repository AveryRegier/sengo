import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireInt32,
} from './operator';
import { bsonTypeName } from '../string/operator';

class ArrayElemAtExpressionOperator
  extends ArrayExpressionOperator<[unknown, unknown]> {
  readonly name = '$arrayElemAt';

  protected childrenOf(operand: [unknown, unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown, unknown],
    context: ExpressionContext,
  ): unknown {
    const [input, indexValue] = evaluated(context, operand);
    if (input === null || input === undefined || indexValue === null || indexValue === undefined) {
      return null;
    }
    requireArray(
      input,
      28689,
      '$arrayElemAt first argument must be an array',
    );
    if (typeof indexValue !== 'number') {
      return this.invalid(
        28690,
        `$arrayElemAt second argument must be a numeric value, but is ${bsonTypeName(indexValue)}`,
      );
    }
    const index = requireInt32(
      indexValue,
      28691,
      '$arrayElemAt second argument must be representable as a 32-bit integer',
    );
    const resolved = index < 0 ? input.length + index : index;
    return resolved < 0 || resolved >= input.length ? undefined : input[resolved];
  }

  protected normalize(operand: unknown): [unknown, unknown] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      return this.invalid(
        16020,
        'Expression $arrayElemAt takes exactly 2 arguments',
      );
    }
    return operand as [unknown, unknown];
  }
}

export const arrayElemAtExpressionOperator =
  new ArrayElemAtExpressionOperator();
