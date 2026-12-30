import { UnaryNumericExpressionOperator } from './unary';

export const expExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$exp',
  invalidCode: 28765,
  evaluate: Math.exp,
});
