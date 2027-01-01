import type { Sort } from '../../util/sort.js';
import type { ProjectionSpec } from '../../util/projection';
import type { ExplainVerbosity } from '../explain';
import type { CursorFlag } from '../../types';

export type Hint = string | Record<string, unknown> | null;

export type FindOptions = {
  sort?: Sort;
  skip?: number;
  limit?: number;
  hint?: Hint;
  projection?: ProjectionSpec;
  batchSize?: number;
  maxTimeMS?: number;
  cursorFlags?: Partial<Record<CursorFlag, boolean>>;
  explain?: ExplainVerbosity;
};

export type CountDocumentsOptions = {
  skip?: number;
  limit?: number;
  explain?: ExplainVerbosity;
};

export type EstimatedDocumentCountOptions = {
  maxTimeMS?: number;
};
