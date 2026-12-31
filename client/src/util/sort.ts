
import {
  bsonSortComparator,
  sortFieldValueResolver,
  type SortDirection,
} from './bsonSort';

export type { SortDirection } from './bsonSort';
export type Sort = Record<string, SortDirection>;

type SortEntry<T> = {
  document: T;
  ordinal: number;
};

export function createDocumentComparator<T>(
  sortSpec: Sort,
): (left: T, right: T) => number {
  const sortKeys = Object.entries(sortSpec);
  return (leftDocument, rightDocument) => {
    for (const [path, direction] of sortKeys) {
      const comparison = bsonSortComparator.compare(
        sortFieldValueResolver.resolve(leftDocument, path, direction),
        sortFieldValueResolver.resolve(rightDocument, path, direction),
      ) * direction;
      if (comparison !== 0) return comparison;
    }
    return 0;
  };
}

export const sort = <T>(sortSpec: Sort): (docs: T[]) => T[] => {
  const compare = createDocumentComparator<T>(sortSpec);
  return (docs: T[]): T[] => {
    return docs.sort(compare);
  };
};

export class BoundedSort<T> {
  private readonly heap: SortEntry<T>[] = [];
  private readonly compare: (left: SortEntry<T>, right: SortEntry<T>) => number;
  private ordinal = 0;

  constructor(sortSpec: Sort, private readonly capacity: number) {
    const compareDocuments = createDocumentComparator<T>(sortSpec);
    this.compare = (left, right) => {
      const comparison = compareDocuments(left.document, right.document);
      return comparison !== 0 ? comparison : left.ordinal - right.ordinal;
    };
  }

  add(document: T): void {
    const entry = { document, ordinal: this.ordinal++ };
    if (this.heap.length < this.capacity) {
      this.heap.push(entry);
      this.siftUp(this.heap.length - 1);
      return;
    }
    if (this.heap.length > 0 && this.compare(entry, this.heap[0]) < 0) {
      this.heap[0] = entry;
      this.siftDown(0);
    }
  }

  size(): number {
    return this.heap.length;
  }

  toArray(): T[] {
    return [...this.heap]
      .sort(this.compare)
      .map(entry => entry.document);
  }

  private siftUp(index: number): void {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(this.heap[index], this.heap[parent]) <= 0) break;
      [this.heap[index], this.heap[parent]] = [
        this.heap[parent],
        this.heap[index],
      ];
      index = parent;
    }
  }

  private siftDown(index: number): void {
    while (true) {
      const left = index * 2 + 1;
      if (left >= this.heap.length) return;
      const right = left + 1;
      const larger = right < this.heap.length &&
        this.compare(this.heap[right], this.heap[left]) > 0
        ? right
        : left;
      if (this.compare(this.heap[larger], this.heap[index]) <= 0) return;
      [this.heap[index], this.heap[larger]] = [
        this.heap[larger],
        this.heap[index],
      ];
      index = larger;
    }
  }
}
