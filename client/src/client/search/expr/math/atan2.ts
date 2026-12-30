import { ArithmeticExpressionOperator } from '../arithmetic/operator';

export const atan2ExpressionOperator = new ArithmeticExpressionOperator({
  name: '$atan2',
  arity: 2,
  nonNumericCode: 51044,
  evaluate: values => Math.atan2(
    values[0] as number,
    values[1] as number,
  ),
});
