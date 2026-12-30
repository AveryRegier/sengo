import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const asinhExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$asinh',
  invalidCode: 28765,
  evaluate: Math.asinh,
});
