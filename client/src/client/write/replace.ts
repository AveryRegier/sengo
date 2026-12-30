import { ObjectId } from 'bson';
import { bsonValueEquals } from '../../util/bsonValue';
import { MongoInvalidArgumentError, MongoServerError } from '../../errors';
import type { WithId } from '../../types';
import { literalEqualityValue } from '../search/expr';

type Document = Record<string, any>;

function immutableIdError(): MongoServerError {
  const error = new MongoServerError('The _id field is immutable');
  error.code = 66;
  return error;
}

export function validateReplacement(replacement: Document): void {
  if (
    replacement === null
    || typeof replacement !== 'object'
    || Array.isArray(replacement)
    || Object.keys(replacement).some(field => field.startsWith('$'))
  ) {
    throw new MongoInvalidArgumentError(
      'Replacement document must not contain update operators',
    );
  }
}

export function replacementIdFromFilter(filter: Document): unknown | undefined {
  if (!Object.prototype.hasOwnProperty.call(filter, '_id')) return undefined;
  return literalEqualityValue(filter._id)?.value;
}

export function buildReplacement<T>(
  replacement: Document,
  inheritedId: unknown | undefined,
): WithId<T> {
  if (
    replacement._id !== undefined
    && inheritedId !== undefined
    && !bsonValueEquals(replacement._id, inheritedId)
  ) {
    throw immutableIdError();
  }
  return {
    ...replacement,
    _id: replacement._id ?? inheritedId ?? new ObjectId().toString(),
  } as WithId<T>;
}
