import { resolveFieldPath } from './fieldPath';

const emptyArraySortValue = Symbol('emptyArraySortValue');

export type SortDirection = 1 | -1;

export class BsonSortComparator {
  compare(left: unknown, right: unknown): number {
    if (Object.is(left, right)) return 0;

    const leftRank = this.typeRank(left);
    const rightRank = this.typeRank(right);
    if (leftRank !== rightRank) return leftRank - rightRank;

    if (
      left === undefined ||
      left === null ||
      left === emptyArraySortValue
    ) return 0;

    const leftNumber = this.numberValue(left);
    const rightNumber = this.numberValue(right);
    if (leftNumber !== undefined && rightNumber !== undefined) {
      return leftNumber === rightNumber ? 0 : leftNumber < rightNumber ? -1 : 1;
    }

    if (left instanceof Date && right instanceof Date) {
      return left.getTime() === right.getTime()
        ? 0
        : left.getTime() < right.getTime() ? -1 : 1;
    }

    const leftText = this.comparisonText(left);
    const rightText = this.comparisonText(right);
    return leftText === rightText ? 0 : leftText < rightText ? -1 : 1;
  }

  extreme(
    values: readonly unknown[],
    direction: SortDirection,
  ): unknown {
    return values.reduce((selected, value) => (
      this.compare(value, selected) * direction < 0 ? value : selected
    ));
  }

  numericValuesEqual(left: unknown, right: unknown): boolean {
    const leftNumber = this.numberValue(left);
    const rightNumber = this.numberValue(right);
    return leftNumber !== undefined &&
      rightNumber !== undefined &&
      leftNumber === rightNumber;
  }

  private typeRank(value: unknown): number {
    if (value === emptyArraySortValue) return 0;
    if (value === undefined || value === null) return 1;
    if (this.numberValue(value) !== undefined) return 3;
    if (typeof value === 'string') return 4;
    if (typeof value === 'boolean') return 6;
    if (value instanceof Date) return 7;

    if (value !== null && typeof value === 'object') {
      const bsonType = (value as { _bsontype?: string })._bsontype;
      if (bsonType === 'Timestamp') return 8;
      if (bsonType === 'ObjectId') return 5;
      return 5;
    }

    if (Array.isArray(value)) return 5;
    return 9;
  }

  private numberValue(value: unknown): number | undefined {
    if (typeof value === 'number') return value;
    if (typeof value === 'bigint') return Number(value);
    if (value === null || typeof value !== 'object') return undefined;

    const bson = value as {
      _bsontype?: string;
      toNumber?: () => number;
      toString?: () => string;
    };
    if (['Int32', 'Long', 'Double', 'Decimal128'].includes(bson._bsontype ?? '')) {
      return Number(bson.toNumber?.() ?? bson.toString?.());
    }
    return undefined;
  }

  private comparisonText(value: unknown): string {
    if (value !== null && typeof value === 'object') {
      const bson = value as {
        _bsontype?: string;
        toHexString?: () => string;
        toString?: () => string;
      };
      if (bson._bsontype) {
        return bson.toHexString?.() ?? bson.toString?.() ?? '';
      }
    }
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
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
