import { ArithmeticExpressionOperator } from './operator';
import { expressionError } from '../expressionOperator';

export const divideExpressionOperator = new ArithmeticExpressionOperator({
  name: '$divide',
  arity: 2,
  nonNumericCode: 14,
  evaluate: values => {
    const [dividend, divisor] = values as [number, number];
    if (divisor === 0) {
      throw expressionError(2, 'Expression $divide cannot divide by zero');
    }
    return dividend / divisor;
  },
});
