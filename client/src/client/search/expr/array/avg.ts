import type { ExpressionContext } from '../expressionOperator';
import { AggregateExpressionOperator, isNumber } from './aggregate';

class AvgExpressionOperator extends AggregateExpressionOperator {
  constructor() {
    super('$avg');
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const numbers = this.values(operand, context).filter(isNumber);
    return numbers.length === 0
      ? null
      : numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  }
}

export const avgExpressionOperator = new AvgExpressionOperator();
