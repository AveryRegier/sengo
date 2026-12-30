import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const acosExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$acos',
  invalidCode: 28765,
  evaluate: Math.acos,
});
