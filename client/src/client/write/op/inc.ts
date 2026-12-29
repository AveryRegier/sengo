import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

export const incOperator: UpdateOperator = {
  validate: (operand) => {
    if (typeof operand !== 'number') {
      throw new MongoServerError('$inc requires numeric values');
    }
  },
  apply: (current, operand, exists) => {
    if (typeof operand !== 'number' || (exists && typeof current !== 'number')) {
      throw new MongoServerError('$inc requires numeric values');
    }
    return { value: exists ? (current as number) + operand : operand };
  },
};
