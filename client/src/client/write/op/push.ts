import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

function isDocument(value: unknown): value is Record<string, unknown> {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value);
}

function valuesFor(operand: unknown): unknown[] {
  if (!isDocument(operand)
      || !Object.prototype.hasOwnProperty.call(operand, '$each')) {
    return [operand];
  }
  if (!Array.isArray(operand.$each)) {
    throw serverError('$push $each requires an array', 2);
  }
  return operand.$each;
}

export const pushOperator: UpdateOperator = {
  validate: valuesFor,
  apply: (current, operand, exists) => {
    if (exists && !Array.isArray(current)) {
      throw serverError('$push requires an array field', 2);
    }
    return { value: [...(exists ? current as unknown[] : []), ...valuesFor(operand)] };
  },
};
