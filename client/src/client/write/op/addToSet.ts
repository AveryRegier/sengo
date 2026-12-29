import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';
import { orderedDeepEqual } from './valueEquality';

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

function isDocument(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function valuesFor(operand: unknown): unknown[] {
  if (!isDocument(operand) || !Object.prototype.hasOwnProperty.call(operand, '$each')) {
    return [operand];
  }
  if (!Array.isArray(operand.$each)) {
    throw serverError('$addToSet $each requires an array', 14);
  }
  return operand.$each;
}

export const addToSetOperator: UpdateOperator = {
  validate(operand: unknown): void {
    valuesFor(operand);
  },
  apply(
    current: unknown,
    operand: unknown,
    exists: boolean,
  ): { value: unknown; remove?: boolean } {
    if (exists && !Array.isArray(current)) {
      throw serverError('$addToSet requires an array field', 2);
    }

    const result = [...(exists ? current as unknown[] : [])];
    for (const value of valuesFor(operand)) {
      if (!result.some(existing => orderedDeepEqual(existing, value))) {
        result.push(value);
      }
    }
    return { value: result };
  },
};
