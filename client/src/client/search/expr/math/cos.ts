import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const cosExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$cos',
  invalidCode: 28765,
  evaluate: Math.cos,
});
