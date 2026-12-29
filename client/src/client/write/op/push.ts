import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

function hasModifier(operand: unknown): boolean {
  return operand !== null
    && typeof operand === 'object'
    && !Array.isArray(operand)
    && Object.keys(operand).some(key => key.startsWith('$'));
}

export const pushOperator: UpdateOperator = {
  validate: (operand) => {
    if (hasModifier(operand)) {
      throw new MongoServerError('$push modifiers are not supported');
    }
  },
  apply: (current, operand, exists) => {
    if (exists && !Array.isArray(current)) {
      throw new MongoServerError('$push requires an array field');
    }
    if (hasModifier(operand)) {
      throw new MongoServerError('$push modifiers are not supported');
    }
    return { value: [...(exists ? current as unknown[] : []), operand] };
  },
};
