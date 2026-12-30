import { ArithmeticExpressionOperator } from './operator';

export const powExpressionOperator = new ArithmeticExpressionOperator({
  name: '$pow',
  arity: 2,
  nonNumericCode: 28762,
  evaluate: values => Math.pow(values[0] as number, values[1] as number),
});
