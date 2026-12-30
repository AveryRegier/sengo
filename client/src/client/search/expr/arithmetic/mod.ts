import { ArithmeticExpressionOperator } from './operator';
import { expressionError } from '../expressionOperator';

export const modExpressionOperator = new ArithmeticExpressionOperator({
  name: '$mod',
  arity: 2,
  nonNumericCode: 16611,
  evaluate: values => {
    const [dividend, divisor] = values as [number, number];
    if (divisor === 0) {
      throw expressionError(16610, 'Expression $mod cannot divide by zero');
    }
    return dividend % divisor;
  },
});
