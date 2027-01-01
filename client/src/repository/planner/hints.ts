import { MongoServerError } from '../../errors.js';
import type { NormalizedIndexKeyRecord } from '../index.js';
import { normalizeIndexHint } from '../../client/search/hint.js';
import type { Hint } from '../../client/search/types.js';

type HintIndex = {
  name: string;
  keys: NormalizedIndexKeyRecord[];
};

export type ResolvedPlannerHint<TIndex> = {
  normalized?: Hint;
  naturalDirection?: 1 | -1;
  isIdIndex: boolean;
  index?: TIndex;
};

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

export function resolvePlannerHint<TIndex extends HintIndex>(
  hint: Hint | undefined,
  indexes: ReadonlyMap<string, TIndex>,
): ResolvedPlannerHint<TIndex> {
  const normalized = normalizeIndexHint(hint);
  const naturalDirection = naturalHintDirection(normalized);
  const isIdIndex = isIdIndexHint(normalized);
  const index = normalized !== undefined &&
    normalized !== null &&
    !naturalDirection &&
    !isIdIndex
    ? findHintedIndex(normalized, indexes)
    : undefined;
  return { normalized, naturalDirection, isIdIndex, index };
}

function findHintedIndex<TIndex extends HintIndex>(
  normalized: Exclude<Hint, null>,
  indexes: ReadonlyMap<string, TIndex>,
): TIndex {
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

function hasSameIndexPattern(
  keys: NormalizedIndexKeyRecord[],
  hint: Record<string, unknown>,
): boolean {
  const entries = Object.entries(hint);
  return keys.length === entries.length && keys.every((key, index) =>
    entries[index][0] === key.field && entries[index][1] === key.order
  );
}
