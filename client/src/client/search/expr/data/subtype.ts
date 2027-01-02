import { Binary } from 'bson';
import { expressionError } from '../expressionOperator';
import { UnaryCompatibilityOperator } from '../compatibilityOperator';

export const subtypeExpressionOperator = new UnaryCompatibilityOperator(
  '$subtype',
  value => {
    if (value == null) return null;
    if (value instanceof Binary) return value.sub_type;
    throw expressionError(10389300, '$subtype argument does not have a subtype');
  },
);
