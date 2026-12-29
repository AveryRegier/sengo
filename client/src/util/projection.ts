import { MongoServerError } from '../errors.js';

export type ProjectionSpec = Record<string, 0 | 1>;

export function validateProjection(spec: ProjectionSpec): void {
  const fields = Object.entries(spec).filter(([field]) => field !== '_id');
  const hasInclusion = fields.some(([, value]) => value === 1);
  const hasExclusion = fields.some(([, value]) => value === 0);
  if (!hasInclusion || !hasExclusion) return;

  const error = new MongoServerError('Cannot mix inclusion and exclusion projection fields');
  error.code = 31254;
  throw error;
}

export function projectDocument<T, U>(doc: T, spec: ProjectionSpec): U {
  validateProjection(spec);
  const source = doc as Record<string, unknown>;
  const includes = Object.values(spec).some(value => value === 1);
  const result: Record<string, unknown> = {};

  if (includes) {
    for (const [field, value] of Object.entries(spec)) {
      if (value === 1 && Object.prototype.hasOwnProperty.call(source, field)) {
        result[field] = source[field];
      }
    }
    if (spec._id !== 0 && Object.prototype.hasOwnProperty.call(source, '_id')) {
      result._id = source._id;
    }
  } else {
    Object.assign(result, source);
    for (const [field, value] of Object.entries(spec)) {
      if (value === 0) delete result[field];
    }
  }

  return result as U;
}
