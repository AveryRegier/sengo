import { resolveFieldPath } from './fieldPath';
import { bsonValueSemantics } from './bsonValue';

const emptyArraySortValue = Symbol('emptyArraySortValue');

export type SortDirection = 1 | -1;

export class BsonSortComparator {
  compare(left: unknown, right: unknown): number {
    if (left === emptyArraySortValue || right === emptyArraySortValue) {
      return left === right
        ? 0
        : left === emptyArraySortValue ? -1 : 1;
    }
    return bsonValueSemantics.compare(left, right);
  }

  extreme(
    values: readonly unknown[],
    direction: SortDirection,
  ): unknown {
    return values.reduce((selected, value) =>
      this.compare(value, selected) * direction < 0 ? value : selected,
    );
  }

}

export class SortFieldValueResolver {
  constructor(private readonly comparator = new BsonSortComparator()) {}

  resolve(
    document: unknown,
    path: string,
    direction: SortDirection,
  ): unknown {
    const values = resolveFieldPath(document, path).values.flatMap(
      fieldValue => this.expandArray(fieldValue.value),
    );
    if (values.length === 0) return undefined;
    return this.comparator.extreme(values, direction);
  }

  private expandArray(value: unknown): unknown[] {
    if (!Array.isArray(value)) return [value];
    if (value.length === 0) return [emptyArraySortValue];
    return value.flatMap(item => this.expandArray(item));
  }
}

export const bsonSortComparator = new BsonSortComparator();
export const sortFieldValueResolver = new SortFieldValueResolver(
  bsonSortComparator,
);
