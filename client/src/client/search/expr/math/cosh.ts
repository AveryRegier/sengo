import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const coshExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$cosh',
  invalidCode: 28765,
  evaluate: Math.cosh,
});
