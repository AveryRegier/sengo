import { MongoServerError } from '../errors.js';
import { matchesDocument } from '../client/search/queryFilter';
import { evaluateComparison } from '../client/search/expression';
import { evaluateQueryExpression, getOperator } from '../client/search/expr/index';

type SliceProjection = {
  $slice: number | [number, number];
};

type ElemMatchProjection = {
  $elemMatch: Record<string, unknown>;
};

export type ProjectionValue =
  | boolean
  | number
  | SliceProjection
  | ElemMatchProjection
  | ProjectionSpec
  | Record<string, unknown>;

export interface ProjectionSpec {
  [field: string]: ProjectionValue;
}

type ProjectionEntry = {
  path: string;
  value: ProjectionValue;
};

type ProjectedValue = {
  exists: boolean;
  value?: unknown;
};

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isExpressionSlice(value: Record<string, unknown>): boolean {
  if (!('$slice' in value) || !Array.isArray(value.$slice)) return false;
  const [input] = value.$slice;
  return Array.isArray(input) ||
    (typeof input === 'string' && input.startsWith('$')) ||
    (isRecord(input) && Object.keys(input).some(key => key.startsWith('$')));
}

function isProjectionSlice(value: unknown): value is SliceProjection {
  return isRecord(value) && '$slice' in value && !isExpressionSlice(value);
}

function isOperatorProjection(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return '$elemMatch' in value ||
    isProjectionSlice(value) ||
    Object.keys(value).some(key => key.startsWith('$'));
}

function isExpressionProjection(value: unknown): value is Record<string, unknown> {
  return isRecord(value) &&
    !('$elemMatch' in value) &&
    !isProjectionSlice(value) &&
    Object.keys(value).some(key => key.startsWith('$'));
}

function isIncludedFlag(value: ProjectionValue): boolean {
  return value === true || (typeof value === 'number' && value !== 0);
}

function isExcludedFlag(value: ProjectionValue): boolean {
  return value === false || value === 0;
}

function projectionEntries(spec: ProjectionSpec, prefix = ''): ProjectionEntry[] {
  return Object.entries(spec).flatMap(([field, value]) => {
    const path = prefix ? `${prefix}.${field}` : field;
    if (isRecord(value) && !isOperatorProjection(value)) {
      return projectionEntries(value as ProjectionSpec, path);
    }
    return [{ path, value }];
  });
}

function validateSlice(path: string, value: unknown): asserts value is number | [number, number] {
  const validNumber = (item: unknown): item is number =>
    typeof item === 'number' && Number.isInteger(item);

  if (validNumber(value)) return;
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    validNumber(value[0]) &&
    validNumber(value[1]) &&
    value[1] >= 0
  ) {
    return;
  }
  throw serverError(`Invalid $slice projection for field "${path}"`, 28724);
}

function validateOperatorProjection(path: string, value: ProjectionValue): void {
  if (!isRecord(value)) return;
  if (isProjectionSlice(value)) {
    validateSlice(path, value.$slice);
  }
  if ('$elemMatch' in value && !isRecord(value.$elemMatch)) {
    throw serverError(
      `Invalid $elemMatch projection for field "${path}"`,
      31274,
    );
  }
}

function validatePathCollisions(entries: ProjectionEntry[]): void {
  for (let index = 0; index < entries.length; index += 1) {
    const current = entries[index];
    for (const other of entries.slice(index + 1)) {
      const currentPrefix = `${current.path}.`;
      const otherPrefix = `${other.path}.`;
      const overlaps = other.path.startsWith(currentPrefix) ||
        current.path.startsWith(otherPrefix);
      if (
        overlaps &&
        (isOperatorProjection(current.value) || isOperatorProjection(other.value))
      ) {
        throw serverError('Projection path collision', 31249);
      }
    }
  }
}

export function validateProjection(spec: ProjectionSpec): void {
  const entries = projectionEntries(spec);
  for (const { path, value } of entries) {
    const segments = path.split('.');
    if (segments.includes('$') && segments[segments.length - 1] !== '$') {
      throw serverError('Positional projection path must end with $', 31394);
    }
    validateOperatorProjection(path, value);
  }
  validatePathCollisions(entries);

  const fields = entries.filter(entry => entry.path !== '_id');
  const hasInclusion = fields.some(entry =>
    isIncludedFlag(entry.value) ||
    isExpressionProjection(entry.value) ||
    (isRecord(entry.value) && ('$elemMatch' in entry.value ||
      entry.path.split('.').includes('$'))),
  );
  const hasExclusion = fields.some(entry => isExcludedFlag(entry.value));
  if (hasInclusion && hasExclusion) {
    throw serverError('Cannot mix inclusion and exclusion projection fields', 31254);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value instanceof Date) return new Date(value);
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneValue(child)]));
  }
  return value;
}

function mergeValues(current: unknown, next: unknown): unknown {
  if (Array.isArray(current) && Array.isArray(next)) {
    return current.map((item, index) =>
      index < next.length ? mergeValues(item, next[index]) : item);
  }
  if (isPlainObject(current) && isPlainObject(next)) {
    const result = { ...current };
    for (const [key, value] of Object.entries(next)) {
      result[key] = Object.prototype.hasOwnProperty.call(result, key)
        ? mergeValues(result[key], value)
        : value;
    }
    return result;
  }
  return next;
}

function projectIncludedPath(source: unknown, segments: string[], arrayElement = false): ProjectedValue {
  if (segments.length === 0) {
    return source === undefined
      ? { exists: false }
      : { exists: true, value: cloneValue(source) };
  }
  if (Array.isArray(source)) {
    return {
      exists: true,
      value: source.map(element => {
        const projected = projectIncludedPath(element, segments, true);
        return projected.exists ? projected.value : {};
      }),
    };
  }
  if (!isPlainObject(source)) return { exists: false };

  const [field, ...rest] = segments;
  if (!Object.prototype.hasOwnProperty.call(source, field)) {
    return arrayElement ? { exists: true, value: {} } : { exists: false };
  }
  const projected = projectIncludedPath(source[field], rest);
  return projected.exists
    ? { exists: true, value: { [field]: projected.value } }
    : arrayElement
      ? { exists: true, value: {} }
      : { exists: false };
}

function setIncludedPath(
  result: Record<string, unknown>,
  path: string,
): void {
  const projected = projectIncludedPath(result.__source, path.split('.'));
  if (!projected.exists) return;
  const merged = mergeValues(result.__projected, projected.value);
  result.__projected = merged;
}

function setComputedPath(
  result: Record<string, unknown>,
  path: string,
  value: unknown,
): void {
  const projected = path.split('.').reverse().reduce<unknown>(
    (nested, field) => ({ [field]: nested }),
    cloneValue(value),
  );
  result.__projected = mergeValues(result.__projected, projected) as Record<string, unknown>;
}

function deletePath(value: unknown, segments: string[]): void {
  if (Array.isArray(value)) {
    value.forEach(item => deletePath(item, segments));
    return;
  }
  if (!isPlainObject(value) || segments.length === 0) return;

  const [field, ...rest] = segments;
  if (!Object.prototype.hasOwnProperty.call(value, field)) return;
  if (rest.length === 0) {
    delete value[field];
  } else {
    deletePath(value[field], rest);
  }
}

function transformPath(
  value: unknown,
  segments: string[],
  transform: (current: unknown) => unknown,
): unknown {
  if (segments.length === 0) {
    return transform(cloneValue(value));
  }
  if (Array.isArray(value)) {
    return value.map(item => transformPath(item, segments, transform));
  }
  if (!isPlainObject(value)) return undefined;

  const [field, ...rest] = segments;
  if (!Object.prototype.hasOwnProperty.call(value, field)) return undefined;
  const result = { ...value };
  result[field] = transformPath(value[field], rest, transform);
  return result;
}

function sliceArray(value: unknown, operand: number | [number, number]): unknown {
  if (!Array.isArray(value)) return value;
  if (typeof operand === 'number') {
    if (operand === 0) return [];
    return operand > 0 ? value.slice(0, operand) : value.slice(operand);
  }
  return value.slice(operand[0], operand[0] + operand[1]);
}

function firstMatchingElement(
  value: unknown,
  path: string,
  query: Record<string, unknown>,
): unknown {
  if (!Array.isArray(value)) return undefined;
  const direct = Object.prototype.hasOwnProperty.call(query, path) ? query[path] : undefined;
  const dottedCriteria = Object.fromEntries(
    Object.entries(query)
      .filter(([field]) => field.startsWith(`${path}.`))
      .map(([field, criterion]) => [field.slice(path.length + 1), criterion]),
  );

  const selected = value.find(element => {
    if (direct !== undefined) {
      if (isRecord(direct) && '$elemMatch' in direct) {
        return getOperator('$elemMatch')?.match([element], direct.$elemMatch) === true;
      }
      return evaluateComparison(element, direct, path);
    }
    return Object.keys(dottedCriteria).length > 0 &&
      matchesDocument(element as Record<string, any>, dottedCriteria);
  });
  return selected;
}

function positionalProjection(
  source: unknown,
  segments: string[],
  query: Record<string, unknown>,
  basePath: string,
): ProjectedValue {
  if (segments.length === 0) {
    const selected = firstMatchingElement(source, basePath, query);
    return selected === undefined
      ? { exists: false }
      : { exists: true, value: [cloneValue(selected)] };
  }
  if (Array.isArray(source)) {
    return {
      exists: true,
      value: source.map(element => {
        const projected = positionalProjection(element, segments, query, basePath);
        return projected.exists ? projected.value : {};
      }),
    };
  }
  if (!isPlainObject(source)) return { exists: false };
  const [field, ...rest] = segments;
  if (!Object.prototype.hasOwnProperty.call(source, field)) return { exists: false };
  const projected = positionalProjection(source[field], rest, query, basePath);
  return projected.exists
    ? { exists: true, value: { [field]: projected.value } }
    : { exists: false };
}

function elemMatchProjection(value: unknown, operand: Record<string, unknown>): unknown {
  if (!Array.isArray(value)) return undefined;
  const operator = getOperator('$elemMatch');
  return value.find(element => operator?.match(element === undefined ? [] : [element], operand) === true);
}

function applyTransformProjection(
  result: Record<string, unknown>,
  path: string,
  transform: (value: unknown) => unknown,
): void {
  const transformed = transformPath(result.__source, path.split('.'), transform);
  if (transformed === undefined) return;
  const changes = projectIncludedPath(transformed, path.split('.'));
  if (changes.exists) {
    result.__projected = mergeValues(result.__projected, changes.value);
  }
}

function projectInclusion(
  source: Record<string, unknown>,
  entries: ProjectionEntry[],
  query: Record<string, unknown>,
): Record<string, unknown> {
  const state = { __source: source, __projected: {} as Record<string, unknown> };
  for (const { path, value } of entries) {
    if (path === '_id' && !isExpressionProjection(value)) continue;
    if (path.endsWith('.$')) {
      const basePath = path.slice(0, -2);
      const projected = positionalProjection(source, basePath.split('.'), query, basePath);
      if (!projected.exists) {
        throw serverError(
          `Positional projection could not find an array element for path "${basePath}"`,
          51246,
        );
      }
      state.__projected = mergeValues(state.__projected, projected.value) as Record<string, unknown>;
    } else if (isIncludedFlag(value)) {
      setIncludedPath(state, path);
    } else if (isProjectionSlice(value)) {
      const operand = value.$slice;
      validateSlice(path, operand);
      applyTransformProjection(state, path, current => sliceArray(current, operand));
    } else if (isRecord(value) && '$elemMatch' in value) {
      const operand = value.$elemMatch;
      if (isRecord(operand)) {
        applyTransformProjection(state, path, current => {
          const selected = elemMatchProjection(current, operand);
          return selected === undefined ? undefined : [selected];
        });
      }
    } else if (isExpressionProjection(value)) {
      setComputedPath(state, path, evaluateQueryExpression(source, value));
    }
  }

  const result = state.__projected;
  if (
    specIncludesId(entries) &&
    !Object.prototype.hasOwnProperty.call(result, '_id') &&
    Object.prototype.hasOwnProperty.call(source, '_id')
  ) {
    result._id = source._id;
  }
  return result;
}

function specIncludesId(entries: ProjectionEntry[]): boolean {
  const id = entries.find(entry => entry.path === '_id');
  return id?.value !== 0 && id?.value !== false;
}

function applyExclusion(
  source: Record<string, unknown>,
  entries: ProjectionEntry[],
): Record<string, unknown> {
  const result = cloneValue(source) as Record<string, unknown>;
  for (const { path, value } of entries) {
    if (isExcludedFlag(value)) {
      deletePath(result, path.split('.'));
    } else if (isRecord(value) && '$slice' in value) {
      const operand = value.$slice;
      validateSlice(path, operand);
      replaceSlice(result, path.split('.'), operand);
    }
  }
  return result;
}

function replaceSlice(value: unknown, segments: string[], operand: number | [number, number]): void {
  if (Array.isArray(value)) {
    value.forEach(item => replaceSlice(item, segments, operand));
    return;
  }
  if (!isPlainObject(value) || segments.length === 0) return;
  const [field, ...rest] = segments;
  if (!Object.prototype.hasOwnProperty.call(value, field)) return;
  if (rest.length === 0) {
    value[field] = sliceArray(value[field], operand);
  } else {
    replaceSlice(value[field], rest, operand);
  }
}

export function projectDocument<T, U>(
  doc: T,
  spec: ProjectionSpec,
  query: Record<string, unknown> = {},
): U {
  validateProjection(spec);
  const source = doc as Record<string, unknown>;
  const entries = projectionEntries(spec);
  const includes = entries.some(entry =>
    isIncludedFlag(entry.value) ||
    isExpressionProjection(entry.value) ||
    (isRecord(entry.value) &&
      '$elemMatch' in entry.value) ||
    entry.path.endsWith('.$'),
  );
  return (includes
    ? projectInclusion(source, entries, query)
    : applyExclusion(source, entries)) as U;
}
