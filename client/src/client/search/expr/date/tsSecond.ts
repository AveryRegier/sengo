import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { timestampPart } from './timestamp';

export const timestampSecondExpressionOperator = new UnaryCompatibilityOperator(
  '$tsSecond',
  value => timestampPart(value, 'seconds'),
);
