import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireUnaryOperand,
} from './operator';

class LastExpressionOperator extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$last';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    const value = evaluated(context, operand)[0];
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) {
      return value === null || Array.isArray(value) ? null : undefined;
    }
    requireArray(
      value,
      28689,
      "$last's argument must be an array, but is not",
    );
    return value[value.length - 1];
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const lastExpressionOperator = new LastExpressionOperator();
