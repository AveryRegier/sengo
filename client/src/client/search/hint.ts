import { MongoServerError } from '../../errors.js';
import type { Hint } from './types.js';

export function normalizeIndexHint(hint: Hint | undefined): Hint | undefined {
  if (hint === undefined || hint === null) return undefined;
  if (typeof hint === 'string') return hint;
  if (typeof hint !== 'object' || Array.isArray(hint)) {
    throw invalidHintError();
  }

  const entries = Object.entries(hint);
  if (entries.length === 0) return undefined;
  if (entries[0][0] === '$natural') {
    if (
      entries.length !== 1 ||
      (entries[0][1] !== 1 && entries[0][1] !== -1)
    ) {
      throw invalidHintError();
    }
    return hint;
  }
  if (entries.some(([field, order]) =>
    field.startsWith('$') ||
    (order !== 1 && order !== -1 && order !== 'text')
  )) {
    throw invalidHintError();
  }
  return hint;
}

function invalidHintError(): MongoServerError {
  const error = new MongoServerError('Invalid hint specification');
  error.code = 2;
  return error;
}
