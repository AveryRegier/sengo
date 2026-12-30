import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireUnaryOperand,
} from './operator';

class FirstExpressionOperator extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$first';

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
      "$first's argument must be an array, but is not",
    );
    return value[0];
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const firstExpressionOperator = new FirstExpressionOperator();
