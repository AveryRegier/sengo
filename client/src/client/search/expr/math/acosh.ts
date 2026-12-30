import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const acoshExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$acosh',
  invalidCode: 28765,
  evaluate: Math.acosh,
});
