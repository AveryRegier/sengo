import { ArithmeticExpressionOperator } from './operator';

export const absExpressionOperator = new ArithmeticExpressionOperator({
  name: '$abs',
  arity: 1,
  acceptScalar: true,
  nonNumericCode: 28765,
  evaluate: values => Math.abs(values[0] as number),
});
