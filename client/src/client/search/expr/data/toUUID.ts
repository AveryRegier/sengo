import { Binary } from 'bson';
import { expressionError } from '../expressionOperator';
import { UnaryCompatibilityOperator } from '../compatibilityOperator';

export const toUUIDExpressionOperator = new UnaryCompatibilityOperator(
  '$toUUID',
  value => {
    if (value == null) return null;
    if (typeof value !== 'string' ||
      !/^[\da-fA-F]{8}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{12}$/.test(value)) {
      throw expressionError(241, 'Invalid UUID string');
    }
    return new Binary(Buffer.from(value.replace(/-/g, ''), 'hex'), 4);
  },
);
