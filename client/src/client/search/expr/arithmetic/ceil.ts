import { UnaryNumericExpressionOperator } from './unary';

export const ceilExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$ceil',
  invalidCode: 28765,
  evaluate: Math.ceil,
});
