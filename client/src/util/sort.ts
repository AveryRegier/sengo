
import {
  bsonSortComparator,
  sortFieldValueResolver,
  type SortDirection,
} from './bsonSort';

export type { SortDirection } from './bsonSort';
export type Sort = Record<string, SortDirection>;

export const sort = <T>(sortSpec: Sort): (docs: T[]) => T[] => {
  return (docs: T[]): T[] => {
    const sortKeys = Object.entries(sortSpec);
    return docs.sort((leftDocument, rightDocument) => {
      for (const [path, direction] of sortKeys) {
        const comparison = bsonSortComparator.compare(
          sortFieldValueResolver.resolve(leftDocument, path, direction),
          sortFieldValueResolver.resolve(rightDocument, path, direction),
        ) * direction;
        if (comparison !== 0) return comparison;
      }
      return 0;
    });
  };
};
