import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const degreesToRadiansExpressionOperator =
  new UnaryNumericExpressionOperator({
    name: '$degreesToRadians',
    invalidCode: 28765,
    evaluate: value => value * Math.PI / 180,
  });
