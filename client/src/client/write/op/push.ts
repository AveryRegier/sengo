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

type PushArguments = {
  values: unknown[];
  position?: number;
};

function argumentsFor(operand: unknown): PushArguments {
  if (!isDocument(operand)
      || !Object.prototype.hasOwnProperty.call(operand, '$each')) {
    return { values: [operand] };
  }
  if (!Array.isArray(operand.$each)) {
    throw serverError('$push $each requires an array', 2);
  }
  if (operand.$position !== undefined
      && (!Number.isInteger(operand.$position) || typeof operand.$position !== 'number')) {
    throw serverError('$push $position requires an integer', 2);
  }
  return {
    values: operand.$each,
    position: operand.$position as number | undefined,
  };
}

function insertionIndex(length: number, position: number | undefined): number {
  if (position === undefined) return length;
  if (position < 0) return Math.max(0, length + position);
  return Math.min(length, position);
}

export const pushOperator: UpdateOperator = {
  validate: argumentsFor,
  apply: (current, operand, exists) => {
    if (exists && !Array.isArray(current)) {
      throw serverError('$push requires an array field', 2);
    }
    const args = argumentsFor(operand);
    const result = [...(exists ? current as unknown[] : [])];
    result.splice(insertionIndex(result.length, args.position), 0, ...args.values);
    return { value: result };
  },
};
