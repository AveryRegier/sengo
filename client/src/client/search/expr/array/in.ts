import type { ExpressionContext } from '../expressionOperator';
import { bsonValueEquals } from '../../../../util/bsonValue';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
} from './operator';

class InExpressionOperator
  extends ArrayExpressionOperator<[unknown, unknown]> {
  readonly name = '$in';

  protected childrenOf(operand: [unknown, unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown, unknown],
    context: ExpressionContext,
  ): unknown {
    const [value, candidates] = evaluated(context, operand);
    requireArray(
      candidates,
      40081,
      '$in requires an array as a second argument',
    );
    return candidates.some(candidate => bsonValueEquals(value, candidate));
  }

  protected normalize(operand: unknown): [unknown, unknown] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      return this.invalid(16020, 'Expression $in takes exactly 2 arguments');
    }
    return operand as [unknown, unknown];
  }
}

export const inExpressionOperator = new InExpressionOperator();
