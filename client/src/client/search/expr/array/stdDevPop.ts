import type { ExpressionContext } from '../expressionOperator';
import { AggregateExpressionOperator, isNumber, standardDeviation } from './aggregate';

class StdDevPopExpressionOperator extends AggregateExpressionOperator {
  constructor() {
    super('$stdDevPop');
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const numbers = this.values(operand, context).filter(isNumber);
    return numbers.length < 1 ? null : standardDeviation(numbers, numbers.length);
  }
}

export const stdDevPopExpressionOperator = new StdDevPopExpressionOperator();
