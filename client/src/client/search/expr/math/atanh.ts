import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const atanhExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$atanh',
  invalidCode: 28765,
  evaluate: Math.atanh,
});
