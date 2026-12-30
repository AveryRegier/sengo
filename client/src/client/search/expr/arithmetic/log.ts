import { ArithmeticExpressionOperator } from './operator';

export const logExpressionOperator = new ArithmeticExpressionOperator({
  name: '$log',
  arity: 2,
  nonNumericCode: 28756,
  evaluate: values =>
    Math.log(values[0] as number) / Math.log(values[1] as number),
});
