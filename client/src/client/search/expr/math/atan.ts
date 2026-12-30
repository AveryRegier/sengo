import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const atanExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$atan',
  invalidCode: 28765,
  evaluate: Math.atan,
});
