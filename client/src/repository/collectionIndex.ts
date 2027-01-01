import { CreateIndexOptions, IndexDefinition, IndexKeyRecord, Order } from "../types";
import { CannotIndexParallelArraysError, DuplicateKeyError, MongoInvalidArgumentError, MongoServerError } from '../errors.js';
import type { CandidateReadOptions, NormalizedIndexKeyRecord } from "./index.js";
import { SortDirection } from "../util/sort";
import { ComparisonOperators, getComparisonFn } from '../client/search/expression.js';
import { matchesDocument } from '../client/search/queryFilter';
import type { FindOptions } from '../client/search/types';
import type { ExplainSink } from '../client/explain';
import type { SelectedIndexEffectContext } from '../client/search/expr/predicate/operator';
import { getOperator } from '../client/search/expr';
import logger from "../client/logger";
import { addContext, addContexts, MetaDataValue } from "clox";
import { expandFieldPathArrays, getFieldPathValues, resolveFieldPath, type FieldPathValue } from '../util/fieldPath';
import {
  isRegularExpression,
  matchesRegex,
} from '../client/search/expr/predicate/regex';
import { bsonSortComparator } from '../util/bsonSort';
import { bsonJsonCodec } from '../util/bsonJson';
import {
  bsonValueIdentityKey,
  bsonValueEquals,
  bsonValueKey,
  sengoObjectIdHex,
} from '../util/bsonValue';

function areIndexValuesEqual(left: unknown, right: unknown): boolean {
  return bsonValueEquals(left, right);
}

function encodeUniqueIndexPathComponent(value: unknown): string {
  return encodeURIComponent(bsonValueKey(value));
}

function decodeSortIndexValue(key: string): string | number | boolean | Date | null {
  if (key === 'null') return null;
  if (key.startsWith('number:')) return Number(key.slice('number:'.length));
  if (key.startsWith('boolean:')) return key === 'boolean:true';
  if (key.startsWith('date:')) return new Date(key.slice('date:'.length));
  if (key.startsWith('string:')) return JSON.parse(key.slice('string:'.length));
  const numeric = Number(key);
  return key !== '' && Number.isFinite(numeric) ? numeric : key;
}

type UniqueIndexMembership = {
  entryKey: string;
  sortValue?: unknown;
  tupleKey: string;
  equivalentEntryKeys: string[];
};

export type IndexCandidate = {
  id: string;
  sortValue: unknown;
  sortValues: unknown[];
  hasSortValue: boolean;
  hasCompleteSortValues: boolean;
};

export type IndexBuildStats = {
  version: 1;
  collectionDocumentCount: number;
  indexedDocumentCount: number;
  membershipCount: number;
  entryCount: number;
  totalEntryBytes: number;
};

export interface CollectionIndex {
  name: string;
  keys: NormalizedIndexKeyRecord[];
  unique: boolean;
  finalFieldUnsafe?: boolean;
  stats?: IndexBuildStats;
  canSatisfyQuery(query: Record<string, any>): boolean;
  scoreForQuery(query: Record<string, any>, options?: any, sink?: ExplainSink, allowSortOnly?: boolean): number;
  findKeysForQuery(query: Record<string, any>, sink?: ExplainSink): string[];
  
  addDocument(doc: Record<string, any>): Promise<void>;
  removeDocument(doc: Record<string, any>): Promise<void>
  hasSameUniqueKey(left: Record<string, any>, right: Record<string, any>): boolean;
  /**
   * Update the index for a document update. Receives the old and new document.
   * The index implementation should decide if any index maintenance is needed.
   * This method should be idempotent and safe to call for any update.
   */
  updateIndexOnDocumentUpdate(
    oldDoc: Record<string, any>,
    newDoc: Record<string, any>,
  ): Promise<IndexUpdateResult>;
  getIndexMap(): Map<string, IndexEntry>;
  isBusy?(): boolean;
  getStatus?(): { pendingInserts: number; runningTasks: number; avgPersistMs: number; estTimeToClearMs: number };
  flush(): Promise<void>;
}

export type IndexUpdateResult = {
  indexName: string;
  entryKeys: string[];
};

export function validateExistingIndex(index: CollectionIndex, keys: NormalizedIndexKeyRecord[], options?: CreateIndexOptions): void {
  if (index.keys.length !== keys.length || index.keys.some((key, i) =>
    key.field !== keys[i].field || key.order !== keys[i].order
  )) {
    throw new MongoInvalidArgumentError(`Index ${index.name} already exists with different keys`);
  }
  if (options?.unique !== undefined && options.unique !== index.unique) {
    throw new MongoInvalidArgumentError(`Index ${index.name} already exists with different uniqueness`);
  }
}

export type IndexOptions = {
  [key: string]: ComparisonOperators | SortDirection | number | undefined | { [key: string]: SortDirection };
} & {
  sort?: {
    [key: string]: SortDirection;
  };
  limit?: number;
};

export type IndexEntryMutation =
  | { sequence: number; kind: 'add'; id: string; sortValue?: any }
  | { sequence: number; kind: 'remove'; id: string }
  | { sequence: number; kind: 'removeMembership'; id: string; sortValue: any };

export class IndexEntry {
  private ids: string[] = [];  // Maintain sorted order
  loadedAt: number;
  dirty: boolean = false;
  added: Set<string> | undefined = undefined;
  removed: Set<string> | undefined = undefined;
  private keys: NormalizedIndexKeyRecord[];  // Index definition
  private sortValues: Map<string, any[]> = new Map();
  private hasCompleteSortValues = true;
  private mutations: IndexEntryMutation[] = [];
  private nextMutationSequence = 0;

  constructor(keys: NormalizedIndexKeyRecord[], data: string = '[]', private readonly unique = false) {
    this.keys = keys;
    this.deserialize(data);
    this.loadedAt = Date.now();
  }

  public add(id: string, sortValue?: any, recordMutation = true): boolean {
    const existingIndex = this.ids.indexOf(id);
    if (this.unique) {
      const duplicateIndex = this.ids.findIndex(existingId =>
        existingId !== id &&
        (this.keys.length === 1 ||
          (this.sortValues.get(existingId) ?? [undefined]).some(existingValue =>
            areIndexValuesEqual(existingValue, sortValue)
          ))
      );
      if (duplicateIndex !== -1) {
        throw new DuplicateKeyError(`E11000 duplicate key error dup key: ${JSON.stringify(sortValue ?? null)}`);
      }
    }

    const hasSortKey = this.keys.length > 1;
    if (existingIndex !== -1) {
      if (!hasSortKey) return false;
      if (!this.unique && sortValue === undefined) return false;
      const values = this.sortValues.get(id) ?? [];
      if (values.some(value => areIndexValuesEqual(value, sortValue))) return false;
      values.push(sortValue);
      this.sortValues.set(id, values);
      this.reorderBySortValue();
      this.recordAdd(id, sortValue, recordMutation);
      return true;
    }

    if (hasSortKey && sortValue !== undefined) {
      this.sortValues.set(id, [sortValue]);
    }
    this.ids.push(id);
    this.reorderBySortValue();
    this.recordAdd(id, sortValue, recordMutation);
    return true;
  }

  private recordAdd(id: string, sortValue: any, recordMutation: boolean): void {
    if (!this.added) this.added = new Set();
    if (this.removed?.has(id)) this.removed.delete(id);
    this.added.add(id);
    this.dirty = true;
    if (recordMutation) {
      this.mutations.push({ sequence: ++this.nextMutationSequence, kind: 'add', id, sortValue });
    }
  }

  private sortValueForOrdering(id: string): any {
    const values = this.sortValues.get(id) ?? [];
    return values.reduce((best, value) =>
      best === undefined || this.compareValues(value, best) < 0 ? value : best
    , undefined);
  }

  private reorderBySortValue(): void {
    if (this.keys.length > 1) {
      this.ids.sort((left, right) =>
        this.compareValues(this.sortValueForOrdering(left), this.sortValueForOrdering(right))
      );
    }
  }

  private compareValues(a: any, b: any): number {
    if (a === undefined && b === undefined) return 0;
    if (a === undefined) return 1;
    if (b === undefined) return -1;

    const comparison = bsonSortComparator.compare(a, b);
    const sortKeyOrder = this.keys.length > 1 &&
      this.keys[this.keys.length - 1].order === -1 ? -1 : 1;
    return comparison * sortKeyOrder;
  }

  public remove(id: string, recordMutation = true): boolean {
    const index = this.ids.indexOf(id);
    if (index !== -1) {
      this.ids.splice(index, 1);
      this.sortValues.delete(id);
      if (!this.removed) {
        this.removed = new Set();
      }
      // Cancel out a previous add in the same dirty cycle.
      if (this.added?.has(id)) {
        this.added.delete(id);
      }
      this.removed.add(id);
      this.dirty = true;
      if (recordMutation) {
        this.mutations.push({ sequence: ++this.nextMutationSequence, kind: 'remove', id });
      }
      return true;
    }
    return false;
  }

  public removeMembership(id: string, sortValue: any, recordMutation = true): boolean {
    if (this.keys.length <= 1) return this.remove(id, recordMutation);
    const values = this.sortValues.get(id);
    if (!values) return false;
    const index = values.findIndex(value => areIndexValuesEqual(value, sortValue));
    if (index === -1) return false;

    values.splice(index, 1);
    if (values.length === 0) {
      this.sortValues.delete(id);
      this.ids = this.ids.filter(existingId => existingId !== id);
      if (!this.removed) this.removed = new Set();
      if (this.added?.has(id)) this.added.delete(id);
      this.removed.add(id);
    } else {
      this.sortValues.set(id, values);
    }
    this.dirty = true;
    if (recordMutation) {
      this.mutations.push({ sequence: ++this.nextMutationSequence, kind: 'removeMembership', id, sortValue });
    }
    this.reorderBySortValue();
    return true;
  }

  public update(newData: string): void {
    this.replaceCommitted(newData, 0);
  }

  public getPendingMutations(): IndexEntryMutation[] {
    return this.mutations.map(mutation => ({ ...mutation }));
  }

  public replaceCommitted(newData: string, acknowledgedThrough: number): void {
    const pending = this.mutations.filter(mutation => mutation.sequence > acknowledgedThrough);
    this.deserialize(newData);
    this.added = undefined;
    this.removed = undefined;
    this.dirty = false;
    this.mutations = pending;
    this.loadedAt = Date.now();

    for (const mutation of pending) {
      if (mutation.kind === 'add') {
        this.add(mutation.id, mutation.sortValue, false);
      } else if (mutation.kind === 'remove') {
        this.remove(mutation.id, false);
      } else {
        this.removeMembership(mutation.id, mutation.sortValue, false);
      }
    }

    this.dirty = pending.length > 0;
  }

  public candidates(): IndexCandidate[] {
    return this.ids.map(id => ({
      id,
      sortValue: this.sortValues.get(id)?.[0],
      sortValues: this.sortValues.get(id) ?? [],
      hasSortValue: this.sortValues.has(id),
      hasCompleteSortValues: this.hasCompleteSortValues,
    }));
  }

  public *iterateCandidates(): IterableIterator<IndexCandidate> {
    for (const id of this.ids) {
      yield {
        id,
        sortValue: this.sortValues.get(id)?.[0],
        sortValues: this.sortValues.get(id) ?? [],
        hasSortValue: this.sortValues.has(id),
        hasCompleteSortValues: this.hasCompleteSortValues,
      };
    }
  }

  public candidateCount(): number {
    return this.ids.length;
  }

  // used by searches
  public toArray(options: IndexOptions = {}): string[] {
    // Return copy of ids array (already maintained in sorted order)
    const workingIds = [...this.ids];
    if(options && Object.keys(options).length > 0) {
      logger.debug('IndexEntry.toArray called with options:', { options: options as MetaDataValue });
      
      // Apply in-memory filtering based on options (e.g., sort and limit)
      // There is a specific optimization where sorting only _id with a limit can reduce the number of documents to load
      if(options.sort?._id && Object.keys(options.sort).length === 1 && options.limit) {
        // Sort by _id only
        return workingIds.sort((a, b) => {
          if (a < b) return options.sort!._id === 1 ? -1 : 1;
          if (a > b) return options.sort!._id === 1 ? 1 : -1;
          return 0;
        }).slice(0, options.limit);
      }
      
      // The whole point of all this code is to avoid loading documents if we can
      // eliminate them based on information we have in the index entry.
      // For compound indexes, only the FINAL field is used for sorting (stored in sortValues).
      // Non-final fields are used to select which index entry to fetch.
      let requestedSortKeys = options.sort ? Object.keys(options.sort).filter(k => k !== '_id') : [];
      
      // Check if we're sorting by the final indexed field
      const finalIndexField = this.keys[this.keys.length - 1].field;
      let needsReversal = false;
      let canOptimize = false;
      
      if (requestedSortKeys.length === 1 && requestedSortKeys[0] === finalIndexField) {
        // Sorting by the final indexed field - we can optimize
        canOptimize = true;
        if (options.sort![finalIndexField] === -this.keys[this.keys.length - 1].order) {
          // Opposite direction - need to reverse
          needsReversal = true;
        }
      } else if (requestedSortKeys.length === 0) {
        // No sort requested, but we can still apply filters/limit on the indexed order
        canOptimize = true;
      }
      addContexts({ canOptimize, needsReversal });
      if(canOptimize) {
        // all sort keys matched, we can apply limit/filters
        // For compound indexes, we can only filter on the final indexed field (the sort key)
        // because that's the only field value we have stored in sortValues
        const finalField = this.keys[this.keys.length - 1].field;
        let results = Object.entries(options)
          // we can only apply filters here for the final indexed key
          .filter(([k])=> k === finalField)
          .reduce((res, [k, opts]) => {
            // Type guard: ensure opts is ComparisonOperators (object with operator keys)
            if (typeof opts === 'object' && opts !== null && !Array.isArray(opts)) {
              return res.filter(id => {
                return (this.sortValues.get(id) ?? [undefined]).some(sortValue =>
                  Object.entries(this.normalizeRegexOptions(opts as ComparisonOperators)).every(([op, val]) => {
                    const compareFn = getComparisonFn(op);
                    return compareFn(sortValue, val);
                  })
                );
              });
            }
            return res;
          }, workingIds);
        
        // Apply reversal if needed BEFORE applying limit
        if (needsReversal) {
          results = results.reverse();
        }
        
        if(options.limit !== undefined && options.limit > 0)
          results = results.slice(0, options.limit);

        return results;
      }
    }
    return workingIds;
  }

  private normalizeRegexOptions(options: ComparisonOperators): Record<string, unknown> {
    if (!Object.prototype.hasOwnProperty.call(options, '$regex')) {
      return options as Record<string, unknown>;
    }
    const { $options, $regex, ...remaining } = options as Record<string, unknown>;
    return {
      ...remaining,
      $regex: { pattern: $regex, options: $options },
    };
  }

  private deserialize(serialized: string) {
    const parsed = bsonJsonCodec.parse<any>(serialized);
    this.ids = [];
    this.sortValues.clear();
    this.hasCompleteSortValues = serialized === '[]';

    const hasSecondaryKey = this.keys.length > 1;
    if (parsed && !Array.isArray(parsed) &&
        (parsed.version === 1 || parsed.version === 2) &&
        Array.isArray(parsed.entries)) {
      this.hasCompleteSortValues = parsed.version === 2;
      for (const [id, sortValues] of parsed.entries) {
        this.ids.push(id);
        if (hasSecondaryKey && Array.isArray(sortValues)) this.sortValues.set(id, sortValues);
      }
      return;
    }
    // Handle both formats: old format ["id1", "id2"] and new format [["id1", sortVal1], ["id2", sortVal2]]
    if (parsed.length > 0 && Array.isArray(parsed[0])) {
      // New format with sort values - trust the order from storage
      this.hasCompleteSortValues = parsed.every((entry: unknown) =>
        Array.isArray(entry) && entry[2] === true);
      for (const entry of parsed) {
        const [id, sortValue] = entry;
        this.ids.push(id);
        if (hasSecondaryKey) {
          const sortValues = this.hasCompleteSortValues
            ? [sortValue, ...entry.slice(3)]
            : [sortValue];
          this.sortValues.set(id, sortValues);
        }
      }
    } else {
      // Old format - trust the order from storage
      this.ids = [...parsed];
    }
  }

  public serialize(): string {
    // If we have sort values, serialize as tuples: [[id, sortValue], ...]
    // Otherwise, use simple array format: [id, ...]
    // Order is already maintained in this.ids
    if (this.keys.length > 1 && this.sortValues.size > 0) {
      const entries = this.ids.map(id => {
        const values = this.sortValues.get(id) ?? [];
        return this.hasCompleteSortValues
          ? [id, values[0], true, ...values.slice(1)]
          : [id, values[0]];
      });
      return bsonJsonCodec.serialize(entries);
    }
    return bsonJsonCodec.serialize(this.ids);
  }
}

export abstract class BaseCollectionIndex implements CollectionIndex {
  name: string;
  keys: NormalizedIndexKeyRecord[];
  unique: boolean;
  finalFieldUnsafe?: boolean;
  stats?: IndexBuildStats;
  private documentCoverageComplete = false;

  constructor(name: string, keys: NormalizedIndexKeyRecord[], unique = false) {
    this.name = name;
    this.keys = keys;
    this.unique = unique;
    // Unique indexes encode missing values as null, so every document belongs
    // to a membership tuple even when its indexed fields are absent.
    this.documentCoverageComplete = unique;
  }

  // --- Public API ---
  public getIndexMap(): Map<string, IndexEntry> {
    return new Map<string, IndexEntry>();
  }

  /**
   * Check if this index can satisfy the given query.
   * For compound indexes with the new design, ALL non-final fields must be present
   * in the query (since they form the index key).
   */
  public canSatisfyQuery(query: Record<string, any>): boolean {
    // First key must be present
    if (this.keys.length === 0 || !query.hasOwnProperty(this.keys[0].field)) {
      return false;
    }
    
    // For compound indexes: ALL non-final fields must be present in query
    // (they form the storage key). Final field is optional (used for sorting).
    const nonFinalKeys = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    for (const key of nonFinalKeys) {
      if (!query.hasOwnProperty(key.field)) {
        return false;
      }

      if (this.getLookupValues(query[key.field]) === null &&
          !this.requiresIndexKeyEnumeration(query[key.field])) {
        return false;
      }
      if (!this.hasIndexCandidateContribution(query[key.field], key.field, true)) {
        return false;
      }
    }
    
    return true;
  }

  /**
   * Get a score for how well this index matches the query.
   * Higher score = more specific index = better match.
   * Score is the number of non-final keys (fields that form the storage key).
   * Bonus points if the index's final field matches the sort field.
   */
  public scoreForQuery(query: Record<string, any>, options?: any, sink?: ExplainSink, allowSortOnly = true): number {
    const canSatisfySort = allowSortOnly && this.canSatisfySortOnly(query, options);
    const canSatisfy = this.canSatisfyQuery(query) || canSatisfySort;
    if (!canSatisfy) {
      sink?.onPlanCandidate(this.name, 0, false, 'noUsableIndexKeysFromQuery', 'index cannot satisfy query');
      return 0;
    }
    // Base score is number of non-final keys (more specific = better)
    const nonFinalKeys = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    let score = canSatisfySort ? 0 : nonFinalKeys.length;
    
    // Add bonus if this index's final field matches the sort field
    // This makes compound indexes preferred when sorting by the final field
    if (options?.sort && this.keys.length > 0 && !this.finalFieldUnsafe) {
      const finalIndexField = this.keys[this.keys.length - 1].field;
      const sortFields = Object.keys(options.sort);
      if (sortFields.length > 0 && sortFields[0] === finalIndexField) {
        score += 10; // Large bonus to strongly prefer indexes that support the sort
      }
    }

    sink?.onPlanCandidate(this.name, score, true, undefined, canSatisfySort
      ? 'index can satisfy sort and limit'
      : 'index can satisfy query');
    return score;
  }

  public canSatisfySortOnly(query: Record<string, any>, options?: FindOptions): boolean {
    const sortFields = Object.keys(options?.sort ?? {});
    return Object.keys(query).length === 0 &&
      this.keys.length === 1 &&
      options?.limit !== undefined &&
      options.limit > 0 &&
      this.documentCoverageComplete &&
      !this.finalFieldUnsafe &&
      sortFields.length === 1 &&
      sortFields[0] === this.keys[0].field;
  }

  public markDocumentCoverageComplete(): void {
    this.documentCoverageComplete = true;
  }

  public hasCompleteDocumentCoverage(): boolean {
    return this.documentCoverageComplete;
  }

  public recordBuildStats(collectionDocumentCount: number): IndexBuildStats {
    const indexedIds = new Set<string>();
    let membershipCount = 0;
    let entryCount = 0;
    let totalEntryBytes = 0;

    for (const entry of this.getIndexMap().values()) {
      const ids = entry.toArray();
      for (const id of ids) indexedIds.add(id);
      membershipCount += ids.length;
      entryCount += 1;
      totalEntryBytes += Buffer.byteLength(entry.serialize(), 'utf8');
    }

    this.stats = {
      version: 1,
      collectionDocumentCount,
      indexedDocumentCount: indexedIds.size,
      membershipCount,
      entryCount,
      totalEntryBytes,
    };
    return this.stats;
  }

  public selectedIndexEffectContext(
    entryKeys: string[],
    finalFieldFiltered: boolean,
  ): SelectedIndexEffectContext {
    return {
      indexName: this.name,
      fields: this.keys.map(key => key.field),
      unique: this.unique,
      entryKeys: [...entryKeys],
      finalFieldFiltered,
      documentCoverageComplete: this.documentCoverageComplete,
      statsComplete: this.stats !== undefined,
      multikeyPossible: this.stats === undefined ||
        this.stats.membershipCount > this.stats.indexedDocumentCount,
    };
  }

  private hasIndexCandidateContribution(
    value: unknown,
    field: string,
    lookupField: boolean,
  ): boolean {
    const index = this.selectedIndexEffectContext([], false);
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).some(key => key.startsWith('$'))
    ) {
      return Object.entries(value).some(([name, operand]) =>
        name.startsWith('$') &&
        getOperator(name)?.canContributeIndexCandidates({
          fieldKey: field,
          queryValue: operand,
          index,
          lookupField,
        }) === true
      );
    }
    return getOperator('$eq')?.canContributeIndexCandidates({
      fieldKey: field,
      queryValue: value,
      index,
      lookupField,
    }) === true;
  }

  public sortEntryKeys(keys: string[], direction: SortDirection): string[] {
    const ordered = [...keys].sort((left, right) => {
      const leftValue = decodeSortIndexValue(left);
      const rightValue = decodeSortIndexValue(right);
      return bsonSortComparator.compare(leftValue, rightValue);
    });
    return direction === -1 ? ordered.reverse() : ordered;
  }

  public sortLookupKeysForQuery(
    keys: string[],
    query: Record<string, any>,
    sort?: FindOptions['sort'],
  ): string[] {
    const sortFields = Object.keys(sort ?? {});
    if (
      this.keys.length !== 1 ||
      sortFields.length !== 1 ||
      sortFields[0] !== this.keys[0].field
    ) {
      return keys;
    }
    const operand = query[sortFields[0]];
    let values: unknown[];
    if (operand !== null && typeof operand === 'object' && !Array.isArray(operand)) {
      if (Array.isArray(operand.$in)) values = operand.$in;
      else if (Object.prototype.hasOwnProperty.call(operand, '$eq')) values = [operand.$eq];
      else return keys;
    } else {
      values = [operand];
    }
    const available = new Set(keys);
    const direction = sort![sortFields[0]];
    const ordered = values
      .flatMap((value, ordinal) =>
        (this.getLookupValues(value) ?? [])
          .filter(key => available.has(key))
          .map(key => ({ key, value, ordinal }))
      )
      .sort((left, right) => {
        const comparison = bsonSortComparator.compare(
          left.value,
          right.value,
        ) * direction;
        return comparison !== 0 ? comparison : left.ordinal - right.ordinal;
      })
      .map(({ key }) => key);
    return ordered.length > 0 ? ordered : keys;
  }

  /**
   * Factory method to create IndexEntry instances with proper keys configuration.
   */
  protected createEntry(data: string = '[]'): IndexEntry {
    return new IndexEntry(this.keys, data, this.unique);
  }

  public async findCandidatesForKeys(
    keys: string[],
    sink?: ExplainSink,
    options?: CandidateReadOptions,
  ): Promise<IndexCandidate[][]> {
    const entries = await Promise.all(keys.map(key => this.fetch(key, sink, options)));
    return entries.map(entry => entry.candidates());
  }

  public async *iterateCandidatesForKeys(
    keys: string[],
    sink?: ExplainSink,
    options?: CandidateReadOptions,
    concurrency = 20,
  ): AsyncGenerator<IndexCandidate, void, unknown> {
    const width = Math.max(1, concurrency);
    for (let position = 0; position < keys.length; position += width) {
      const entries = await Promise.all(
        keys
          .slice(position, position + width)
          .map(key => this.fetch(key, sink, options)),
      );
      for (const entry of entries) {
        yield* entry.iterateCandidates();
      }
    }
  }

  public prepareCandidates(
    entries: IndexCandidate[][],
    query: Record<string, any>,
    options?: FindOptions,
  ): { ids: string[]; ordered: boolean; finalFieldFiltered: boolean; orderedEntries?: string[][] } {
    const candidates = entries.flat();
    const finalField = this.keys[this.keys.length - 1]?.field;
    const finalFieldQuery = query[finalField];
    const finalFieldUsesMod = finalFieldQuery !== null &&
      typeof finalFieldQuery === 'object' &&
      !Array.isArray(finalFieldQuery) &&
      Object.prototype.hasOwnProperty.call(finalFieldQuery, '$mod');
    const valuesSafe = this.keys.length > 1 && !this.finalFieldUnsafe &&
      candidates.every(candidate =>
        candidate.hasSortValue &&
        (!finalFieldUsesMod || candidate.hasCompleteSortValues));
    const finalFieldUsesNot = finalFieldQuery !== null &&
      typeof finalFieldQuery === 'object' &&
      !Array.isArray(finalFieldQuery) &&
      Object.prototype.hasOwnProperty.call(finalFieldQuery, '$not');
    const finalFieldFiltered = valuesSafe &&
      finalFieldQuery !== undefined &&
      !finalFieldUsesNot &&
      this.hasIndexCandidateContribution(finalFieldQuery, finalField, false);
    const filtered = finalFieldFiltered
      ? candidates.filter(candidate =>
        candidate.sortValues.some(sortValue =>
          matchesDocument(
            { [finalField]: sortValue },
            { [finalField]: query[finalField] },
          )))
      : candidates;
    const sortFields = Object.keys(options?.sort ?? {});
    const sortById = sortFields.length === 1 && sortFields[0] === '_id';
    const sortByFinal = valuesSafe && sortFields.length === 1 &&
      sortFields[0] === finalField;
    const sortBySingleIndex = this.keys.length === 1 && sortFields.length === 1 &&
      sortFields[0] === finalField;
    const indexOrder = this.keys[this.keys.length - 1]?.order;
    // Sengo intentionally treats missing compound-index final values as the same
    // null/empty state as persisted entries. Avoiding full scans keeps S3 read cost
    // bounded, even though MongoDB can distinguish every missing-value case.
    const canUseStoredOrder = !valuesSafe && !this.finalFieldUnsafe && this.keys.length > 1 &&
      sortFields.length === 1 && sortFields[0] === finalField &&
      sortFields[0] !== '_id' && (indexOrder === 1 || indexOrder === -1);
    const sortByStoredOrder = canUseStoredOrder && entries.length === 1;
    const ordered = sortById || sortByFinal || sortBySingleIndex || sortByStoredOrder;
    if (sortById || sortByFinal) {
      const direction = options!.sort![sortFields[0]];
      filtered.sort((a, b) => {
        const left = sortById
          ? a.id
          : bsonSortComparator.extreme(a.sortValues, direction);
        const right = sortById
          ? b.id
          : bsonSortComparator.extreme(b.sortValues, direction);
        return bsonSortComparator.compare(left, right) * direction;
      });
    } else if (sortByStoredOrder && options!.sort![finalField] !== indexOrder) {
      filtered.reverse();
    }
    const orderedEntries = canUseStoredOrder && entries.length > 1
      ? entries.map(entry => {
        const ids = entry.map(candidate => candidate.id);
        return options!.sort![finalField] === indexOrder ? ids : ids.reverse();
      })
      : undefined;
    return { ids: filtered.map(candidate => candidate.id), ordered, finalFieldFiltered, orderedEntries };
  }

  public appliedPredicates(query: Record<string, any>, finalFieldFiltered: boolean): Record<string, unknown> {
    const predicates: Record<string, unknown> = {};
    const lookupKeys = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    for (const { field } of lookupKeys) {
      const value = query[field];
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const operatorKeys = Object.keys(value).filter(key => key.startsWith('$'));
        if (operatorKeys.length === 0) {
          predicates[field] = value;
        } else if (Array.isArray(value.$in)) predicates[field] = { $in: value.$in };
        else if (value.$eq !== undefined) predicates[field] = { $eq: value.$eq };
        else if (value.$regex !== undefined) {
          predicates[field] = {
            $regex: value.$regex,
            ...(value.$options !== undefined ? { $options: value.$options } : {}),
          };
        } else if (
          ['$gt', '$gte', '$lt', '$lte'].some(operator =>
            Object.prototype.hasOwnProperty.call(value, operator))
        ) {
          predicates[field] = value;
        }
      } else if (isRegularExpression(value)) {
        predicates[field] = value;
      } else {
        predicates[field] = value;
      }
    }
    const finalField = this.keys[this.keys.length - 1]?.field;
    if (this.keys.length > 1 && finalFieldFiltered && query[finalField] !== undefined) {
      predicates[finalField] = query[finalField];
    }
    return predicates;
  }

  public fullyCoversQuery(
    query: Record<string, any>,
    hasResidual: boolean,
    finalFieldFiltered: boolean,
  ): boolean {
    if (hasResidual) return false;
    const applied = this.appliedPredicates(query, finalFieldFiltered);
    return Object.entries(query).every(([field, predicate]) =>
      Object.prototype.hasOwnProperty.call(applied, field) &&
      bsonValueEquals(applied[field], predicate)
    );
  }

  /**
   * Updates only the index memberships whose entry key or sort value changed.
   */
  public async updateIndexOnDocumentUpdate(
    oldDoc: Record<string, any>,
    newDoc: Record<string, any>,
  ): Promise<IndexUpdateResult> {
    const id = oldDoc?._id ?? newDoc?._id;
    if (id === undefined) throw new MongoInvalidArgumentError('Document must have an _id');

    const oldMemberships = this.getDocumentMemberships(oldDoc);
    const newMemberships = this.getDocumentMemberships(newDoc);
    const entryKeys = new Set([...oldMemberships.keys(), ...newMemberships.keys()]);
    const results = await Promise.allSettled(
      [...entryKeys].map(async entryKey => {
        const oldValues = oldMemberships.get(entryKey) ?? [];
        const newValues = newMemberships.get(entryKey) ?? [];
        const removedValues = this.subtractIndexValues(oldValues, newValues);
        const addedValues = this.subtractIndexValues(newValues, oldValues);
        if (removedValues.length === 0 && addedValues.length === 0) {
          return undefined;
        }
        const changed = await this.changeSpecifiIndexEntry(
          entryKey,
          String(id),
          entry => {
            let changed = false;
            for (const value of removedValues) {
              changed = entry.removeMembership(String(id), value) || changed;
            }
            for (const value of addedValues) {
              changed = entry.add(String(id), value) || changed;
            }
            return changed;
          },
        );
        return changed ? entryKey : undefined;
      }),
    );
    const errors = results
      .filter(result => result.status === 'rejected')
      .map(result => (result as PromiseRejectedResult).reason);
    if (errors.length > 0) {
      const duplicateKeyError = errors.find(error => error instanceof DuplicateKeyError);
      if (duplicateKeyError) throw duplicateKeyError;
      throw new MongoServerError(
        `Failed to update index for keys: ${errors.map(error => error.message).join(', ')}`,
        { cause: errors[0] },
      );
    }
    await this.flush();
    return {
      indexName: this.name,
      entryKeys: results.flatMap(result =>
        result.status === 'fulfilled' && result.value !== undefined
          ? [result.value]
          : []
      ),
    };
  }

  public async addDocument(doc: Record<string, any>): Promise<void> {
    if (this.keys.length === 1 && !this.hasFirstKey(doc)) {
      this.documentCoverageComplete = false;
    }
    if (this.unique) {
      return this.changeUniqueIndex(doc, true);
    }
    return await this.changeIndex(doc,  (entry, id, keys) => {
      if (keys.length <= 1) return entry.add(id);
      const sortValues = this.getIndexFieldValues(doc, keys[keys.length - 1].field);
      if (sortValues.length === 0) return entry.add(id);
      return sortValues.reduce(
        (changed, sortValue) => entry.add(id, sortValue) || changed,
        false,
      );
    });
  }
  
  /**
   * Remove a document from the index for the appropriate key.
   * Subclasses may override to add persistence or other side effects.
   */
  public async removeDocument(doc: Record<string, any>): Promise<void> {
    if (this.unique) {
      return this.changeUniqueIndex(doc, false);
    }
    return await this.changeIndex(doc, (entry, id) => entry.remove(id));
  }

  private async changeUniqueIndex(doc: Record<string, any>, add: boolean): Promise<void> {
    if (doc._id === undefined) throw new MongoInvalidArgumentError('Document must have an _id');
    const id = String(doc._id);
    const memberships = this.getUniqueIndexMemberships(doc);
    if (!add) {
      for (const entryKey of new Set(
        memberships.flatMap(membership => membership.equivalentEntryKeys),
      )) {
        await this.changeSpecifiIndexEntry(entryKey, id, entry => entry.remove(id));
      }
      return;
    }

    const attempted: UniqueIndexMembership[] = [];
    try {
      for (const membership of memberships) {
        for (const equivalentEntryKey of new Set(
          membership.equivalentEntryKeys,
        )) {
          if (equivalentEntryKey === membership.entryKey) continue;
          const equivalentEntry = await this.fetch(equivalentEntryKey);
          if (equivalentEntry.toArray().some(candidate => candidate !== id)) {
            throw new DuplicateKeyError(
              `E11000 duplicate key error dup key: ${JSON.stringify(membership.sortValue ?? null)}`,
            );
          }
        }
        let changed = false;
        try {
          await this.changeSpecifiIndexEntry(
            membership.entryKey,
            id,
            entry => {
              changed = entry.add(id, membership.sortValue);
              return changed;
            },
          );
        } catch (error) {
          if (changed && !(error instanceof DuplicateKeyError)) attempted.push(membership);
          throw error;
        }
        if (changed) attempted.push(membership);
      }
    } catch (error) {
      const cleanupErrors: unknown[] = [];
      for (const membership of attempted.reverse()) {
        try {
          await this.changeSpecifiIndexEntry(
            membership.entryKey,
            id,
            entry => entry.removeMembership(id, membership.sortValue),
          );
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      if (cleanupErrors.length > 0) {
        throw new MongoServerError(
          `Unique index claim failed and ${cleanupErrors.length} membership(s) could not be rolled back`,
          { cause: error instanceof Error ? error : new Error(String(error)) },
        );
      }
      throw error;
    }
  }

  private async changeIndex(doc: Record<string, any>, fn: (entry: IndexEntry, id: string, keys: NormalizedIndexKeyRecord[]) => boolean) {
    if (doc._id === undefined) throw new MongoInvalidArgumentError('Document must have an _id');
    const id = String(doc._id);
    if (!this.hasFirstKey(doc)) {
      // If the first key is not set, we don't index this document
      return;
    }
    const allTheKeys = this.makeAllIndexEntryKeys(doc);
    const results = await Promise.allSettled(
      allTheKeys.map(key => this.changeSpecifiIndexEntry(key, id, fn))
    );
    // Handle results if needed
    const errors = results.filter(r => r.status === 'rejected').map(r => (r as PromiseRejectedResult).reason);
    if (errors.length) {
      const duplicateKeyError = errors.find(error => error instanceof DuplicateKeyError);
      if (duplicateKeyError) {
        throw duplicateKeyError;
      }
      throw new MongoServerError(`Failed to update index for keys: ${errors.map(e => e.message).join(', ')}`,  { cause: errors[0] });
    }
    return void 0;
  }

  private async changeSpecifiIndexEntry(key: string, id: string, fn: (entry: IndexEntry, id: string, keys: NormalizedIndexKeyRecord[]) => boolean) {
    let entry = await this.fetch(key);
    let changed = false;
    if (entry) {
      changed = fn(entry, id, this.keys);
    }

    if (entry && entry.dirty) {
      await this.persist(key, entry);
    }
    return changed;
  }

  public findKeysForQuery(query: Record<string, any>, sink?: ExplainSink): string[] {
    // For compound indexes, only use non-final fields to build the index key
    // The final field is used for sorting within the index entry
    const keysForIndexPath = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    
    // Build index keys by combining non-final field values from the query
    const keys = keysForIndexPath.reduce((acc, key, idx) => {
      const valueToFind = query[key.field];
      if (valueToFind === undefined || (valueToFind === null && !this.unique)) {
        // If any non-final field is missing, we can't build a complete key
        // Stop here and return what we have so far
        return acc;
      }

      const newKeys = this.getLookupValues(valueToFind);
      if (newKeys === null) {
        return [];
      }
      
      if (acc.length === 0) {
        return newKeys;
      }
      
      // Combine with previous keys using | separator
      return newKeys.flatMap((v: string) => 
        acc.map((current: string) => `${current}|${v}`)
      );
    }, [] as string[]);

    sink?.onIndexKeys(this.name, keys.length);
    return keys;
  }

  public async findKeysForQueryAsync(
    query: Record<string, any>,
    sink?: ExplainSink,
    options?: FindOptions,
  ): Promise<string[]> {
    return this.findKeysForQuery(query, sink);
  }

  public makeAllIndexEntryKeys(doc: Record<string, any>): string[] {
    if (this.unique) {
      return Array.from(new Set(this.getUniqueIndexMemberships(doc).map(membership => membership.entryKey)));
    }
    const validKeys: NormalizedIndexKeyRecord[] = this.filterValidKeysForRecord(doc);
    return this.mapKeyValuesToIndexFormat(validKeys, doc);
  }

  private getUniqueIndexMemberships(doc: Record<string, any>): UniqueIndexMembership[] {
    const valuesByField = this.keys.map(key => {
      const resolution = resolveFieldPath(doc, key.field);
      const values = expandFieldPathArrays(resolution);
      return values.length > 0 ? values : [{ value: null, arrayAncestry: [] }];
    });

    this.validateNoParallelArrays(valuesByField);

    type TupleValue = {
      values: unknown[];
      ancestry: Map<string, number>;
    };
    const tupleValues: TupleValue[] = [];
    const combine = (fieldIndex: number, current: TupleValue): void => {
      if (fieldIndex === valuesByField.length) {
        tupleValues.push(current);
        return;
      }

      for (const value of valuesByField[fieldIndex]) {
        const ancestry = new Map(current.ancestry);
        const pathCounts = new Map<string, number>();
        let compatible = true;
        for (const position of value.arrayAncestry) {
          const ordinal = pathCounts.get(position.path) ?? 0;
          pathCounts.set(position.path, ordinal + 1);
          const ancestryKey = `${position.path}#${ordinal}`;
          const existingIndex = ancestry.get(ancestryKey);
          if (existingIndex !== undefined && existingIndex !== position.index) {
            compatible = false;
            break;
          }
          ancestry.set(ancestryKey, position.index);
        }
        if (compatible) {
          combine(fieldIndex + 1, {
            values: [...current.values, value.value],
            ancestry,
          });
        }
      }
    };
    combine(0, { values: [], ancestry: new Map() });

    const memberships = new Map<string, UniqueIndexMembership>();
    for (const tuple of tupleValues) {
      const tupleParts = tuple.values.map(bsonValueIdentityKey);
      const tupleKey = JSON.stringify(tupleParts);
      const pathValues = this.keys.length > 1 ? tuple.values.slice(0, -1) : tuple.values;
      const entryKey = pathValues.map(encodeUniqueIndexPathComponent).join('|');
      memberships.set(tupleKey, {
        entryKey,
        equivalentEntryKeys: this.equivalentUniqueIndexEntryKeys(pathValues),
        ...(this.keys.length > 1 ? { sortValue: tuple.values[tuple.values.length - 1] } : {}),
        tupleKey,
      });
    }
    return Array.from(memberships.values());
  }

  private validateNoParallelArrays(valuesByField: FieldPathValue[][]): void {
    for (let leftIndex = 0; leftIndex < valuesByField.length; leftIndex++) {
      const leftPaths = new Set(valuesByField[leftIndex].flatMap(value =>
        value.arrayAncestry.map(position => position.path)
      ));
      for (let rightIndex = leftIndex + 1; rightIndex < valuesByField.length; rightIndex++) {
        const rightPaths = new Set(valuesByField[rightIndex].flatMap(value =>
          value.arrayAncestry.map(position => position.path)
        ));
        for (const leftPath of leftPaths) {
          for (const rightPath of rightPaths) {
            if (
              leftPath !== rightPath &&
              !leftPath.startsWith(`${rightPath}.`) &&
              !rightPath.startsWith(`${leftPath}.`)
            ) {
              throw new CannotIndexParallelArraysError(
                `Cannot create a compound multikey index with parallel arrays at "${leftPath}" and "${rightPath}"`,
              );
            }
          }
        }
      }
    }
  }

  private filterValidKeysForRecord(doc: Record<string, any>) {
    const validKeys: NormalizedIndexKeyRecord[] = [];
    // we have to stop the key generation once any field is not defined
    this.keys.forEach(key => {
      const resolution = resolveFieldPath(doc, key.field);
      if (resolution.exists && this.getIndexFieldValues(doc, key.field).length > 0) {
        validKeys.push(key);
      }
    });
    return validKeys;
  }

  private mapKeyValuesToIndexFormat(validKeys: NormalizedIndexKeyRecord[], doc: Record<string, any>): string[] {
    // For compound indexes, only use non-final fields in the S3 key
    // The final field is used for sorting within the index entry
    const keysForIndexPath = validKeys.length > 1 ? validKeys.slice(0, -1) : validKeys;
    
    return keysForIndexPath.reduce((acc, key) => {
      const newKeys = this.getIndexFieldValues(doc, key.field).map(value =>
        this.unique
          ? bsonValueKey(value)
          : sengoObjectIdHex(value) ?? `${value}`
      );
      if (acc.length === 0) {
        return newKeys;
      }
      return newKeys.map((v: string) => acc.map((current: string) => `${current}|${v}`)).flat();
    }, [] as string[]);
  }

  private getIndexFieldValues(doc: Record<string, any>, field: string): any[] {
    if (!this.unique) {
      return getFieldPathValues(doc, field)
        .filter(({ value }) => value !== undefined)
        .flatMap(({ value }) =>
        Array.isArray(value) ? value : [value]
      );
    }
    return expandFieldPathArrays(resolveFieldPath(doc, field)).map(({ value }) => value);
  }

  public hasSameUniqueKey(left: Record<string, any>, right: Record<string, any>): boolean {
    if (!this.unique) return false;
    const leftKeys = this.getUniqueIndexMemberships(left).map(membership => membership.tupleKey).sort();
    const rightKeys = this.getUniqueIndexMemberships(right).map(membership => membership.tupleKey).sort();
    return leftKeys.length === rightKeys.length &&
      leftKeys.every((value, index) => value === rightKeys[index]);
  }

  private equivalentUniqueIndexEntryKeys(values: unknown[]): string[] {
    const variants = values.map(value => {
      const hex = sengoObjectIdHex(value);
      if (hex === undefined) return [encodeUniqueIndexPathComponent(value)];
      return [
        encodeURIComponent(`bson:ObjectId:${hex}`),
        encodeURIComponent(`string:${JSON.stringify(hex)}`),
        encodeURIComponent(`string:${JSON.stringify(hex.toUpperCase())}`),
      ];
    });
    return variants.reduce<string[]>((keys, valueKeys) =>
      keys.flatMap(key => valueKeys.map(valueKey =>
        key.length > 0 ? `${key}|${valueKey}` : valueKey
      )),
    ['']).filter(key => key.length > 0);
  }

  private getDocumentMemberships(
    doc: Record<string, any>,
  ): Map<string, unknown[]> {
    if (this.unique) {
      const result = new Map<string, unknown[]>();
      for (const membership of this.getUniqueIndexMemberships(doc)) {
        const values = result.get(membership.entryKey) ?? [];
        values.push(membership.sortValue);
        result.set(membership.entryKey, values);
      }
      return result;
    }

    const sortValues = this.keys.length > 1
      ? this.getIndexFieldValues(doc, this.keys[this.keys.length - 1].field)
      : [undefined];
    const values = sortValues.length > 0 ? sortValues : [undefined];
    return new Map(this.makeAllIndexEntryKeys(doc).map(key => [key, [...values]]));
  }

  private subtractIndexValues(left: unknown[], right: unknown[]): unknown[] {
    return left.filter(value =>
      !right.some(candidate => bsonValueEquals(value, candidate)),
    );
  }

  protected async persist(key: string, entry: IndexEntry): Promise<void> {
    // Default implementation does nothing, subclasses should override
    // to add persistence logic (e.g. to a database or file)
  }

  public async flush(): Promise<void> {
    // No async persistence in memory, so just resolve immediately
    return;
  }

  // --- Abstract methods (must be implemented by subclass) ---

  abstract findIdsForKey(key: string, options?: IndexOptions, sink?: ExplainSink): Promise<string[]>;

  // --- Protected methods ---
  protected async fetch(
    key: string,
    _sink?: ExplainSink,
    _options?: CandidateReadOptions,
  ): Promise<IndexEntry> {
    // In-memory: always return empty
    // Use factory method to create entry
    return this.createEntry();
  }

  protected hasFirstKey(doc: Record<string, any>): boolean {
    if (this.unique) return true;
    return this.getIndexFieldValues(doc, this.keys[0]?.field ?? '')
      .some(value => value !== undefined && value !== null && value !== '');
  }

  private getLookupValues(valueToFind: any): string[] | null {
    if (valueToFind === undefined || valueToFind === null) {
      return this.unique && valueToFind === null
        ? [encodeUniqueIndexPathComponent(null)]
        : null;
    }

    if (valueToFind instanceof Date) {
      return this.unique
        ? [encodeUniqueIndexPathComponent(valueToFind)]
        : [`${valueToFind}`];
    }

    if (typeof valueToFind === 'object' && !Array.isArray(valueToFind)) {
      if (!Object.keys(valueToFind).some(key => key.startsWith('$'))) {
        return [this.unique
          ? encodeUniqueIndexPathComponent(valueToFind)
          : `${valueToFind}`];
      }
      if (Array.isArray(valueToFind.$in)) {
        if (
          !this.unique &&
          valueToFind.$in.some((value: unknown) => value == null || value === '')
        ) {
          return null;
        }
        return valueToFind.$in.flatMap((v: any) =>
          this.lookupComponents(v)
        );
      }

      if (valueToFind.$eq !== undefined) {
        return this.lookupComponents(valueToFind.$eq);
      }

      return null;
    }

    return this.lookupComponents(valueToFind);
  }

  private lookupComponents(value: unknown): string[] {
    const objectId = sengoObjectIdHex(value);
    if (!this.unique) {
      if (objectId === undefined) return [`${value}`];
      return [...new Set([objectId, objectId.toUpperCase()])];
    }
    const hex = sengoObjectIdHex(value);
    if (hex === undefined) return [encodeUniqueIndexPathComponent(value)];
    return [
      encodeURIComponent(`bson:ObjectId:${hex}`),
      encodeURIComponent(`string:${JSON.stringify(hex)}`),
      encodeURIComponent(`string:${JSON.stringify(hex.toUpperCase())}`),
    ];
  }

  protected requiresIndexKeyEnumeration(value: unknown): boolean {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return isRegularExpression(value) ||
        ['$exists', '$regex', '$gt', '$gte', '$lt', '$lte']
          .some(operator => Object.prototype.hasOwnProperty.call(value, operator));
    }
    return isRegularExpression(value);
  }

  protected entryKeyMatchesQuery(key: string, query: Record<string, any>): boolean {
    const lookupKeys = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    const values = key.split('|');
    return lookupKeys.every(({ field }, index) => {
      const operand = query[field];
      const indexedValue = this.decodedIndexKeyValue(values[index]);
      if (isRegularExpression(operand)) {
        return matchesRegex(indexedValue, operand);
      }
      if (operand === null || typeof operand !== 'object' || Array.isArray(operand)) {
        return this.indexKeyValuesEqual(values[index], operand);
      }
      if (operand.$exists !== undefined && operand.$exists !== true) return false;
      if (operand.$eq !== undefined) {
        return bsonValueEquals(indexedValue, operand.$eq);
      }
      if (Array.isArray(operand.$in)) {
        return operand.$in.some((value: unknown) =>
          bsonValueEquals(indexedValue, value));
      }
      if (operand.$regex !== undefined) {
        return matchesRegex(indexedValue, {
          pattern: operand.$regex,
          options: operand.$options,
        });
      }
      if (operand.$exists !== undefined) return operand.$exists === true;
      return matchesDocument(
        { [field]: indexedValue },
        { [field]: operand },
      );
    });
  }

  private decodedIndexKeyValue(value: string): unknown {
    const decoded = decodeURIComponent(value);
    if (!this.unique) return decoded;
    if (decoded === 'null') return null;
    if (decoded.startsWith('bson:ObjectId:')) {
      return decoded.slice('bson:ObjectId:'.length);
    }
    if (decoded.startsWith('number:')) return Number(decoded.slice('number:'.length));
    if (decoded.startsWith('boolean:')) return decoded === 'boolean:true';
    if (decoded.startsWith('date:')) return new Date(decoded.slice('date:'.length));
    if (decoded.startsWith('string:')) {
      try {
        return JSON.parse(decoded.slice('string:'.length));
      } catch {
        return decoded;
      }
    }
    return decoded;
  }

  private indexKeyValuesEqual(indexValue: string, queryValue: unknown): boolean {
    return decodeURIComponent(indexValue) ===
      decodeURIComponent(this.indexLookupValue(queryValue));
  }

  private indexLookupValue(value: unknown): string {
    return this.unique ? encodeUniqueIndexPathComponent(value) : `${value}`;
  }

  removeIdFromAllKeys<U>(id: string, doc: Record<string, any>): unknown {
    return Promise.resolve();
  }
}

export function normalizeIndexKeys(keys: IndexDefinition | IndexDefinition[]): NormalizedIndexKeyRecord[] {
  if (!keys) {
    throw new MongoInvalidArgumentError('Keys must be defined for creating an index');
  }
  let keysArray: IndexDefinition[];
  if (!Array.isArray(keys)) {
    keysArray = [keys];
  } else {
    keysArray = keys;
  }
  const normalizedKeys = keysArray.map((key) => {
    if (typeof key === 'string') {
      return [{ field: key, order: 1 as Order }];
    } else if (typeof key === 'object') {
      return Object.entries(key as IndexKeyRecord).map(([field, order]) => ({ field, order }));
    } else {
      throw new MongoInvalidArgumentError('Invalid index key format');
    }
  }).flat();
  return normalizedKeys;
}
