import { UnaryCompatibilityOperator } from '../compatibilityOperator';

export const isNumberExpressionOperator = new UnaryCompatibilityOperator(
  '$isNumber',
  value => typeof value === 'number' ||
    typeof value === 'bigint' ||
    (
      value !== null &&
      typeof value === 'object' &&
      ['Int32', 'Long', 'Double', 'Decimal128'].includes(
        String((value as { _bsontype?: unknown })._bsontype),
      )
    ),
);
