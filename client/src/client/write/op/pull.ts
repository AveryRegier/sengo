import { isDeepStrictEqual } from 'node:util';
import { MongoServerError } from '../../../errors';
import { isOperatorRecord } from '../../search/expr/predicate/operator';
import { matchesQueryValue } from '../../search/expr';
import type { UpdateOperator } from './operator';

function matchesPullOperand(value: unknown, operand: unknown): boolean {
  return isOperatorRecord(operand)
    ? matchesQueryValue(value, operand)
    : isDeepStrictEqual(value, operand);
}

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

export const pullOperator: UpdateOperator = {
  apply(current, operand, exists) {
    if (!exists) return { value: current, unchanged: true };
    if (!Array.isArray(current)) {
      throw serverError('$pull requires an array field', 2);
    }

    const value = current.filter(item => !matchesPullOperand(item, operand));
    return value.length === current.length
      ? { value: current, unchanged: true }
      : { value };
  },
};
