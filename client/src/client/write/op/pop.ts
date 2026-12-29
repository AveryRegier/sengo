import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

function directionOf(operand: unknown): -1 | 1 {
  if (operand !== -1 && operand !== 1) {
    throw serverError('$pop direction must be -1 or 1', 9);
  }
  return operand;
}

export const popOperator: UpdateOperator = {
  validate: directionOf,
  apply(current, operand, exists) {
    const direction = directionOf(operand);
    if (!exists) return { value: current, unchanged: true };
    if (!Array.isArray(current)) {
      throw serverError('$pop requires an array field', 14);
    }
    if (current.length === 0) return { value: current, unchanged: true };

    return {
      value: direction === -1 ? current.slice(1) : current.slice(0, -1),
    };
  },
};
