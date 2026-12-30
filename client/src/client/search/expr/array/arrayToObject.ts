import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  isRecord,
  requireArray,
  requireUnaryOperand,
} from './operator';

class ArrayToObjectExpressionOperator
  extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$arrayToObject';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    const input = evaluated(context, operand)[0];
    if (input === null || input === undefined) return null;
    requireArray(input, 40386, '$arrayToObject requires an array input');
    return input.reduce<Record<string, unknown>>((result, pair) => {
      if (isRecord(pair) && 'k' in pair && 'v' in pair) {
        result[String(pair.k)] = pair.v;
        return result;
      }
      if (Array.isArray(pair) && pair.length === 2) {
        result[String(pair[0])] = pair[1];
        return result;
      }
      return this.invalid(
        40397,
        '$arrayToObject requires an array of size 2 arrays',
      );
    }, {});
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const arrayToObjectExpressionOperator =
  new ArrayToObjectExpressionOperator();
