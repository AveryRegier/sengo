import { ObjectId } from 'bson';
import { expressionError } from '../expressionOperator';
import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { bsonTypeName } from '../string/operator';

export const toObjectIdExpressionOperator = new UnaryCompatibilityOperator(
  '$toObjectId',
  value => {
    if (value == null) return null;
    if (typeof value !== 'string') {
      throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to objectId`);
    }
    if (value.length !== 24) {
      throw expressionError(241, 'Invalid string length for ObjectId');
    }
    if (!/^[\da-fA-F]{24}$/.test(value)) {
      throw expressionError(241, 'Invalid character in ObjectId string');
    }
    return new ObjectId(value);
  },
);
