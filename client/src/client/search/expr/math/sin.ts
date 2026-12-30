import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const sinExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$sin',
  invalidCode: 28765,
  evaluate: Math.sin,
});
