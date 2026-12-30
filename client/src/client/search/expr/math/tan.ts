import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const tanExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$tan',
  invalidCode: 28765,
  evaluate: Math.tan,
});
