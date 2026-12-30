import { UnaryNumericExpressionOperator } from '../arithmetic/unary';

export const radiansToDegreesExpressionOperator =
  new UnaryNumericExpressionOperator({
    name: '$radiansToDegrees',
    invalidCode: 28765,
    evaluate: value => value * 180 / Math.PI,
  });
