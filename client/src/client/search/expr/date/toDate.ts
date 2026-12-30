import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import { dateFromUnknown } from './time';

class ToDateExpressionOperator extends DateExpressionOperator<unknown> {
  readonly name = '$toDate';

  protected childrenOf(operand: unknown): unknown[] {
    return [operand];
  }

  protected evaluateNormalized(
    operand: unknown,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand);
    if (value === null || value === undefined) return null;
    const date = dateFromUnknown(value);
    if (!date) return this.invalid(241, '$toDate failed to convert value');
    return date;
  }

  protected normalize(operand: unknown): unknown {
    return operand;
  }
}

export const toDateExpressionOperator = new ToDateExpressionOperator();
