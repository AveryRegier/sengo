import type { Sort } from '../../util/sort.js';
import type { ProjectionSpec } from '../../util/projection';
import type { ExplainVerbosity } from '../explain';

export type FindOptions = {
  sort?: Sort;
  skip?: number;
  limit?: number;
  projection?: ProjectionSpec;
  batchSize?: number;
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
