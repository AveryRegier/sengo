import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const sinhExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$sinh',
  invalidCode: 28765,
  evaluate: Math.sinh,
});
