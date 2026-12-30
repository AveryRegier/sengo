import { MongoServerError } from '../../errors';
import { literalEqualityValue } from '../search/expr';
import { matchesDocument } from '../search/queryFilter';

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

export function expandArrayUpdatePaths(
  document: Document,
  path: string,
  context: ArrayUpdateContext,
): string[] {
  if (!path.split('.').some(segment => segment.startsWith('$'))) return [path];

  const filters = validateArrayFilters(context.arrayFilters);
  const expanded: string[] = [];

  function visit(
    current: any,
    depth: number,
    concreteSegments: string[],
    originalSegments: string[],
  ): void {
    const segments = path.split('.');
    const segment = segments[depth];
    if (depth === segments.length) {
      expanded.push(concreteSegments.join('.'));
      return;
    }

    const positional = positionalKind(segment);
    if (positional) {
      if (!Array.isArray(current)) {
        throw positionalError(`The path '${path}' must exist in the document`);
      }

      const indexes = positional === 'first'
        ? selectedArrayIndex(
          current,
          originalSegments.join('.'),
          context.filter ?? {},
          path,
        )
        : current.flatMap((element, index) => (
          positional === 'all' || matchesDocument(
            { [positional]: element },
            filters.get(positional)!,
          )
            ? [index]
            : []
        ));

      for (const index of indexes) {
        visit(
          current[index],
          depth + 1,
          [...concreteSegments, String(index)],
          [...originalSegments, String(index)],
        );
      }
      return;
    }

    const next = current === null || current === undefined
      ? undefined
      : current[segment];
    visit(
      next,
      depth + 1,
      [...concreteSegments, segment],
      [...originalSegments, segment],
    );
  }

  visit(document, 0, [], []);
  return expanded;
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
