import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { bsonTypeName } from '../string/operator';

export const typeExpressionOperator = new UnaryCompatibilityOperator(
  '$type',
  bsonTypeName,
);
