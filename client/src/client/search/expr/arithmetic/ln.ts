import { UnaryNumericExpressionOperator } from './unary';

export const lnExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$ln',
  invalidCode: 28765,
  evaluate: Math.log,
});
