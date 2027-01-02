import type { ExpressionContext } from '../expressionOperator';
import { AggregateExpressionOperator, isNumber, standardDeviation } from './aggregate';

class StdDevSampExpressionOperator extends AggregateExpressionOperator {
  constructor() {
    super('$stdDevSamp');
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const numbers = this.values(operand, context).filter(isNumber);
    return numbers.length < 2 ? null : standardDeviation(numbers, numbers.length - 1);
  }
}

export const stdDevSampExpressionOperator = new StdDevSampExpressionOperator();
