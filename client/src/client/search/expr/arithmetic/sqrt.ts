import { UnaryNumericExpressionOperator } from './unary';

export const sqrtExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$sqrt',
  invalidCode: 28765,
  evaluate: Math.sqrt,
});
