import { UnaryNumericExpressionOperator } from './unary';

export const floorExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$floor',
  invalidCode: 28765,
  evaluate: Math.floor,
});
