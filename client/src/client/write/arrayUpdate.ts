import { MongoServerError } from '../../errors';
import { literalEqualityValue } from '../search/expr';
import { matchesDocument } from '../search/queryFilter';
import { bsonValueEquals, bsonValueKey } from '../../util/bsonValue';

type Document = Record<string, any>;

const IDENTIFIER = /^[a-z][a-z0-9]*$/;
const FILTERED_SEGMENT = /^\$\[([^\]]+)\]$/;

export type ArrayFilter = Record<string, any>;

export type ArrayUpdateContext = {
  filter?: Document;
  arrayFilters?: ArrayFilter[];
};

export function hasPositionalArrayUpdate(update: Document): boolean {
  return Object.values(update).some(fields =>
    fields !== null &&
    typeof fields === 'object' &&
    !Array.isArray(fields) &&
    Object.keys(fields).some(path =>
      path.split('.').some(segment => positionalKind(segment) !== undefined)
    )
  );
}

export function positionalArrayFilterQueries(
  update: Document,
  arrayFilters: ArrayFilter[] | undefined,
): Document[] | undefined {
  const filters = validateArrayFilters(arrayFilters);
  const queries: Document[] = [];

  for (const fields of Object.values(update)) {
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
      return undefined;
    }
    for (const path of Object.keys(fields)) {
      const segments = path.split('.');
      const query: Document = {};
      const concretePrefix: string[] = [];
      let hasFilteredPosition = false;

      for (const segment of segments) {
        const position = positionalKind(segment);
        if (position === undefined) {
          concretePrefix.push(segment);
          continue;
        }
        if (position === 'first' || position === 'all') return undefined;
        const arrayFilter = filters.get(position);
        if (!arrayFilter) return undefined;
        hasFilteredPosition = true;

        for (const [field, condition] of Object.entries(arrayFilter)) {
          const suffix = field === position
            ? []
            : field.startsWith(`${position}.`)
              ? field.slice(position.length + 1).split('.')
              : undefined;
          if (!suffix) return undefined;
          const indexedPath = [...concretePrefix, ...suffix].join('.');
          if (
            Object.prototype.hasOwnProperty.call(query, indexedPath) &&
            !bsonValueEquals(query[indexedPath], condition)
          ) {
            return undefined;
          }
          query[indexedPath] = condition;
        }
      }

      if (!hasFilteredPosition || Object.keys(query).length === 0) return undefined;
      queries.push(query);
    }
  }

  const unique = new Map(
    queries.map(query => [bsonValueKey(query), query]),
  );
  return Array.from(unique.values());
}

export function validateArrayUpdatePaths(
  paths: string[],
  arrayFilters: ArrayFilter[] | undefined,
): void {
  const filters = validateArrayFilters(arrayFilters);
  const usedIdentifiers = new Set<string>();

  for (const path of paths) {
    for (const segment of path.split('.')) {
      if (segment === '$' || segment === '$[]') continue;
      if (!segment.startsWith('$')) continue;

      const match = FILTERED_SEGMENT.exec(segment);
      if (!match || !IDENTIFIER.test(match[1]) || !filters.has(match[1])) {
        throw positionalError(`Invalid array update path: ${path}`);
      }
      usedIdentifiers.add(match[1]);
    }
  }

  for (const identifier of filters.keys()) {
    if (!usedIdentifiers.has(identifier)) {
      throw positionalError(
        `The array filter for identifier '${identifier}' was not used in the update`,
        9,
      );
    }
  }
}

export function arrayIndexesForSegment(
  values: unknown[],
  segment: string,
  context: ArrayUpdateContext,
  arrayPath: string,
  updatePath: string,
): number[] | undefined {
  const positional = positionalKind(segment);
  if (positional === undefined) return undefined;
  const filters = validateArrayFilters(context.arrayFilters);
  return positional === 'first'
    ? selectedArrayIndex(values, arrayPath, context.filter ?? {}, updatePath)
    : values.flatMap((element, index) => (
      positional === 'all' || matchesDocument(
        { [positional]: element },
        filters.get(positional)!,
      )
        ? [index]
        : []
    ));
}

function validateArrayFilters(
  arrayFilters: ArrayFilter[] | undefined,
): Map<string, ArrayFilter> {
  if (arrayFilters === undefined) return new Map();
  if (!Array.isArray(arrayFilters)) {
    throw positionalError('arrayFilters must be an array');
  }

  const result = new Map<string, ArrayFilter>();
  for (const filter of arrayFilters) {
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
      throw positionalError('Each array filter must be a document');
    }
    const identifiers = new Set(
      Object.keys(filter).map(key => key.split('.')[0]),
    );
    if (identifiers.size !== 1) {
      throw positionalError('Each array filter must use exactly one identifier');
    }
    const identifier = identifiers.values().next().value;
    if (
      !identifier ||
      !IDENTIFIER.test(identifier) ||
      result.has(identifier)
    ) {
      throw positionalError('Invalid array filter identifier');
    }
    result.set(identifier, filter);
  }
  return result;
}

function positionalKind(segment: string): 'first' | 'all' | string | undefined {
  if (segment === '$') return 'first';
  if (segment === '$[]') return 'all';
  return FILTERED_SEGMENT.exec(segment)?.[1];
}

function selectedArrayIndex(
  values: unknown[],
  arrayPath: string,
  filter: Document,
  updatePath: string,
): number[] {
  const condition = filter[arrayPath];
  if (condition === undefined) {
    throw positionalError(
      `The positional operator did not find the match needed from the query: ${updatePath}`,
    );
  }

  const elemMatch = isElemMatch(condition);
  const equality = literalEqualityValue(condition);
  if (!elemMatch && !equality) {
    throw positionalError(
      `The positional operator did not find the match needed from the query: ${updatePath}`,
    );
  }

  const index = values.findIndex(element => elemMatch
    ? element !== null
      && typeof element === 'object'
      && matchesDocument(element as Document, elemMatch)
    : matchesDocument(
      { value: element },
      { value: equality!.value },
    ));
  if (index === -1) {
    throw positionalError(
      `The positional operator did not find the match needed from the query: ${updatePath}`,
    );
  }
  return [index];
}

function isElemMatch(value: unknown): Document | undefined {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) return undefined;
  const entries = Object.entries(value);
  const operand = entries.length === 1 && entries[0][0] === '$elemMatch'
    ? entries[0][1]
    : undefined;
  return operand !== null && typeof operand === 'object' && !Array.isArray(operand)
    ? operand as Document
    : undefined;
}

function positionalError(message: string, code = 2): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}
