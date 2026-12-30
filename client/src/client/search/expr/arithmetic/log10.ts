import { UnaryNumericExpressionOperator } from './unary';

export const log10ExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$log10',
  invalidCode: 28765,
  evaluate: Math.log10,
});
