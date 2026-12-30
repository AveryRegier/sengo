import { isDeepStrictEqual } from 'node:util';
import { MongoServerError } from '../../errors';
import { bsonSortComparator } from '../../util/bsonSort';
import { resolveFieldPath } from '../../util/fieldPath';

export class DistinctValueCollector {
  constructor(private readonly field: string) {
    this.validateFieldPath();
  }

  collect(documents: Record<string, any>[]): unknown[] {
    const values: unknown[] = [];

    for (const document of documents) {
      const resolved = resolveFieldPath(document, this.field);
      for (const { value } of resolved.values) {
        const candidates = Array.isArray(value) ? value : [value];
        for (const candidate of candidates) {
          if (
            candidate !== undefined &&
            !values.some(existing =>
              isDeepStrictEqual(existing, candidate) ||
              bsonSortComparator.numericValuesEqual(existing, candidate)
            )
          ) {
            values.push(candidate);
          }
        }
      }
    }

    return values;
  }

  private validateFieldPath(): void {
    if (this.field.length === 0) {
      throw this.invalidFieldPath(40352);
    }

    if (this.field.split('.').some(segment => segment.length === 0)) {
      throw this.invalidFieldPath(15998);
    }
  }

  private invalidFieldPath(code: number): MongoServerError {
    const error = new MongoServerError(`Invalid field path '${this.field}'`);
    error.code = code;
    return error;
  }
}
