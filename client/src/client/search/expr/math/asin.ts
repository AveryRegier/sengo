import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const asinExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$asin',
  invalidCode: 28765,
  evaluate: Math.asin,
});
