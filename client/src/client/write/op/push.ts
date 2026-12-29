import { MongoServerError } from '../../../errors';
import { sort as sortDocuments } from '../../../util/sort';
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
  sort?: number | Record<string, number>;
  slice?: number;
};

function sortFor(value: unknown): number | Record<string, number> | undefined {
  if (value === undefined) return undefined;
  if (value === 1 || value === -1) return value;
  if (isDocument(value)
      && Object.values(value).every(direction => direction === 1 || direction === -1)) {
    return value as Record<string, number>;
  }
  throw serverError('$push $sort must be 1, -1, or an object of field directions', 2);
}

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
  if (operand.$slice !== undefined
      && (!Number.isInteger(operand.$slice) || typeof operand.$slice !== 'number')) {
    throw serverError('$push $slice requires an integer', 2);
  }
  return {
    values: operand.$each,
    position: operand.$position as number | undefined,
    sort: sortFor(operand.$sort),
    slice: operand.$slice as number | undefined,
  };
}

function insertionIndex(length: number, position: number | undefined): number {
  if (position === undefined) return length;
  if (position < 0) return Math.max(0, length + position);
  return Math.min(length, position);
}

function sortedValues(values: unknown[], spec: number | Record<string, number>): unknown[] {
  if (typeof spec !== 'number') {
    return sortDocuments(spec as Record<string, 1 | -1>)(values);
  }
  return values.sort((left, right) => {
    const comparableLeft = left as string | number | bigint;
    const comparableRight = right as string | number | bigint;
    if (comparableLeft === comparableRight) return 0;
    if (comparableLeft < comparableRight) return -spec;
    if (comparableLeft > comparableRight) return spec;
    return 0;
  });
}

export const pushOperator: UpdateOperator = {
  validate: argumentsFor,
  apply: (current, operand, exists) => {
    if (exists && !Array.isArray(current)) {
      throw serverError('$push requires an array field', 2);
    }
    const args = argumentsFor(operand);
    let result = [...(exists ? current as unknown[] : [])];
    result.splice(insertionIndex(result.length, args.position), 0, ...args.values);
    if (args.sort !== undefined) result = sortedValues(result, args.sort);
    if (args.slice !== undefined) {
      result = args.slice >= 0
        ? result.slice(0, args.slice)
        : result.slice(args.slice);
    }
    return { value: result };
  },
};
