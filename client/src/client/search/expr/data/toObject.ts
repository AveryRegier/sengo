import { expressionError } from '../expressionOperator';
import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { bsonTypeName } from '../string/operator';

export const toObjectExpressionOperator = new UnaryCompatibilityOperator(
  '$toObject',
  value => {
    if (value == null) return null;
    if (typeof value !== 'string') {
      throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to object`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw expressionError(241, 'Failed to parse value as valid JSON object');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw expressionError(241, "expected type 'object' for valid JSON conversion");
    }
    return parsed;
  },
);
