import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const tanhExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$tanh',
  invalidCode: 28765,
  evaluate: Math.tanh,
});
