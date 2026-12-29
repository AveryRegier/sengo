import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';
import { orderedDeepEqual } from './valueEquality';

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

function valuesOf(operand: unknown): unknown[] {
  if (!Array.isArray(operand)) {
    throw serverError('$pullAll requires an array operand', 2);
  }
  return operand;
}

export const pullAllOperator: UpdateOperator = {
  validate: valuesOf,
  apply(current, operand, exists) {
    const values = valuesOf(operand);
    if (!exists || values.length === 0) return { value: current, unchanged: true };
    if (!Array.isArray(current)) {
      throw serverError('$pullAll requires an array field', 2);
    }

    const value = current.filter(item =>
      !values.some(candidate => orderedDeepEqual(item, candidate)));
    return value.length === current.length
      ? { value: current, unchanged: true }
      : { value };
  },
};
