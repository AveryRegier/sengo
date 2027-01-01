import { MongoServerError } from '../../errors.js';
import type { NormalizedIndexKeyRecord } from '../../repository/index.js';
import type { Hint } from './types.js';

type HintIndex = {
  name: string;
  keys: NormalizedIndexKeyRecord[];
};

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

export function naturalHintDirection(hint?: Hint): 1 | -1 | undefined {
  const normalized = normalizeIndexHint(hint);
  if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
    return undefined;
  }
  const direction = normalized.$natural;
  return direction === 1 || direction === -1 ? direction : undefined;
}

export function isIdIndexHint(hint?: Hint): boolean {
  const normalized = normalizeIndexHint(hint);
  if (normalized === '_id_') return true;
  if (
    !normalized ||
    typeof normalized !== 'object' ||
    Array.isArray(normalized)
  ) {
    return false;
  }
  const entries = Object.entries(normalized);
  return entries.length === 1 &&
    entries[0][0] === '_id' &&
    entries[0][1] === 1;
}

export function resolveIndexHint<T extends HintIndex>(
  hint: Hint,
  indexes: ReadonlyMap<string, T>,
): T {
  const normalized = normalizeIndexHint(hint)!;
  const index = typeof normalized === 'string'
    ? indexes.get(normalized)
    : [...indexes.values()].find(candidate =>
      hasSameIndexPattern(candidate.keys, normalized)
    );
  if (index) return index;

  const error = new MongoServerError(
    'Hint does not identify an existing index',
  );
  error.code = 2;
  throw error;
}

function invalidHintError(): MongoServerError {
  const error = new MongoServerError('Invalid hint specification');
  error.code = 2;
  return error;
}

function hasSameIndexPattern(
  keys: NormalizedIndexKeyRecord[],
  hint: Record<string, unknown>,
): boolean {
  const entries = Object.entries(hint);
  return keys.length === entries.length && keys.every((key, index) =>
    entries[index][0] === key.field && entries[index][1] === key.order
  );
}
