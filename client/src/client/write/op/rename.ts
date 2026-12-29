import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

type Document = Record<string, any>;

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}

function segmentsOf(path: unknown): string[] {
  if (typeof path !== 'string') {
    throw serverError('$rename requires string paths', 2);
  }
  const segments = path.split('.');
  if (segments.some(segment => !segment || segment.startsWith('$')
      || /^(0|[1-9]\d*)$/.test(segment)
      || segment === '__proto__' || segment === 'constructor' || segment === 'prototype')) {
    throw serverError(`Invalid $rename path: ${path}`, 2);
  }
  return segments;
}

function valueAt(document: Document, segments: string[]): { exists: boolean; value: unknown } {
  let current: any = document;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)
        || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return { exists: false, value: undefined };
    }
    current = current[segment];
  }
  return { exists: true, value: current };
}

function removeAt(document: Document, segments: string[], depth = 0): Document {
  const segment = segments[depth];
  if (!Object.prototype.hasOwnProperty.call(document, segment)) return document;
  if (depth === segments.length - 1) {
    const copy = { ...document };
    delete copy[segment];
    return copy;
  }
  const child = document[segment];
  if (child === null || typeof child !== 'object' || Array.isArray(child)) return document;
  const next = removeAt(child, segments, depth + 1);
  if (next === child) return document;
  return { ...document, [segment]: next };
}

function setAt(document: Document, segments: string[], value: unknown, depth = 0): Document {
  const segment = segments[depth];
  if (depth === segments.length - 1) return { ...document, [segment]: value };
  const child = Object.prototype.hasOwnProperty.call(document, segment)
    ? document[segment]
    : undefined;
  if (child !== undefined
      && (child === null || typeof child !== 'object' || Array.isArray(child))) {
    throw serverError(`Cannot create field at ${segments.join('.')}`, 2);
  }
  return {
    ...document,
    [segment]: setAt(child ?? {}, segments, value, depth + 1),
  };
}

export const renameOperator: UpdateOperator = {
  validate: (operand, sourcePath) => {
    const source = segmentsOf(sourcePath);
    const destination = segmentsOf(operand);
    if (source.join('.') === destination.join('.')) {
      throw serverError('$rename source and destination must differ', 2);
    }
    if (source[0] === '_id' || destination[0] === '_id') {
      throw serverError('The _id field is immutable', 66);
    }
  },
  applyDocument: (document, sourcePath, operand) => {
    const source = segmentsOf(sourcePath);
    const destination = segmentsOf(operand);
    const existing = valueAt(document, source);
    if (!existing.exists) return document;
    return setAt(removeAt(document, source), destination, existing.value);
  },
};
