import { isDeepStrictEqual } from 'node:util';
import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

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

function orderedDeepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => orderedDeepEqual(value, right[index]));
  }
  if (isDocument(left) && isDocument(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length
      && leftKeys.every((key, index) =>
        key === rightKeys[index] && orderedDeepEqual(left[key], right[key]));
  }
  return isDeepStrictEqual(left, right);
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
