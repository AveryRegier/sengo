import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { timestampPart } from './timestamp';

export const timestampIncrementExpressionOperator = new UnaryCompatibilityOperator(
  '$tsIncrement',
  value => timestampPart(value, 'increment'),
);
