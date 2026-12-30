import type { Sort } from '../../util/sort.js';
import type { ProjectionSpec } from '../../util/projection';
import type { ExplainVerbosity } from '../explain';
import type { CursorFlag } from '../../types';

export type FindOptions = {
  sort?: Sort;
  skip?: number;
  limit?: number;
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
