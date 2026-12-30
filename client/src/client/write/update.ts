import { bsonValueEquals } from '../../util/bsonValue';
import { literalEqualityValue } from '../search/expr';
import { ObjectId } from 'bson';
import { MongoServerError } from '../../errors';
import { addToSetOperator } from './op/addToSet';
import { currentDateOperator } from './op/currentDate';
import { incOperator } from './op/inc';
import { maxOperator } from './op/max';
import { minOperator } from './op/min';
import { mulOperator } from './op/mul';
import type { UpdateOperator } from './op/operator';
import { popOperator } from './op/pop';
import { pullOperator } from './op/pull';
import { pullAllOperator } from './op/pullAll';
import { pushOperator } from './op/push';
import { renameOperator } from './op/rename';
import { setOperator } from './op/set';
import { setOnInsertOperator } from './op/setOnInsert';
import { unsetOperator } from './op/unset';
import {
  arrayIndexesForSegment,
  validateArrayUpdatePaths,
  type ArrayFilter,
  type ArrayUpdateContext,
} from './arrayUpdate';

type Document = Record<string, any>;

const operators: Record<string, UpdateOperator> = {
  $set: setOperator,
  $setOnInsert: setOnInsertOperator,
  $inc: incOperator,
  $currentDate: currentDateOperator,
  $max: maxOperator,
  $min: minOperator,
  $mul: mulOperator,
  $rename: renameOperator,
  $unset: unsetOperator,
  $push: pushOperator,
  $addToSet: addToSetOperator,
  $pull: pullOperator,
  $pop: popOperator,
  $pullAll: pullAllOperator,
};

export function validateUpdate(
  update: Document,
  options: { arrayFilters?: ArrayFilter[] } = {},
): void {
  const supported = Object.keys(operators);
  if (!update || typeof update !== 'object' || Array.isArray(update)
      || Object.keys(update).length === 0
      || Object.keys(update).some(key => !Object.prototype.hasOwnProperty.call(operators, key))) {
    const error = new MongoServerError(
      `Update document must contain supported update operators (${supported.join(', ')}). Full document replacement is not yet supported.`,
    );
    error.code = 9;
    throw error;
  }
  const paths: string[] = [];
  for (const [operator, fields] of Object.entries(update)) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      throw new MongoServerError(`${operator} requires an object`);
    }
    for (const [path, operand] of Object.entries(fields)) {
      const segments = path.split('.');
      if (segments.some(segment => !segment
          || segment === '__proto__' || segment === 'constructor' || segment === 'prototype')) {
        const error = new MongoServerError(`Unsupported update path: ${path}`);
        error.code = 2;
        throw error;
      }
      if (paths.some(other => other === path || other.startsWith(`${path}.`) || path.startsWith(`${other}.`))) {
        throw new MongoServerError(`Conflicting update path: ${path}`);
      }
      paths.push(path);
      operators[operator].validate?.(operand, path);
    }
  }
  validateArrayUpdatePaths(paths, options.arrayFilters);
}

function updatePath(
  document: Document,
  path: string,
  operator: UpdateOperator,
  operand: unknown,
  operationTime: Date,
  context: ArrayUpdateContext = {},
): Document {
  if (!operator.apply) {
    throw new MongoServerError('Update operator requires document-level application');
  }
  const apply = operator.apply;
  const segments = path.split('.');

  function leafChange(current: any, segment: string) {
    const exists = Object.prototype.hasOwnProperty.call(current, segment);
    const change = apply(current[segment], operand, exists, { operationTime });
    return {
      ...change,
      unchanged: change.unchanged || (change.remove === true && !exists),
    };
  }

  function applyLeaf(current: any, segment: string): any {
    const change = leafChange(current, segment);
    if (change.unchanged) return current;
    const copy = Array.isArray(current) ? current.slice() : { ...current };
    if (change.remove) {
      if (Array.isArray(copy)) copy[Number(segment)] = null;
      else delete copy[segment];
    } else {
      if (Array.isArray(copy)) {
        while (copy.length < Number(segment)) copy.push(null);
      }
      copy[segment] = change.value;
    }
    return copy;
  }

  function visit(current: any, depth: number, concretePath: string[]): any {
    const segment = segments[depth];
    if (segment.startsWith('$')) {
      if (!Array.isArray(current)) {
        const error = new MongoServerError(`The path '${path}' must exist in the document`);
        error.code = 2;
        throw error;
      }
      const indexes = arrayIndexesForSegment(
        current,
        segment,
        context,
        concretePath.join('.'),
        path,
      );
      let copy = current;
      for (const index of indexes!) {
        if (depth === segments.length - 1) {
          const change = leafChange(current, String(index));
          if (change.unchanged) continue;
          if (copy === current) copy = current.slice();
          if (change.remove) copy[index] = null;
          else copy[index] = change.value;
          continue;
        }
        const next = visit(
          current[index],
          depth + 1,
          [...concretePath, String(index)],
        );
        if (next !== current[index]) {
          if (copy === current) copy = current.slice();
          copy[index] = next;
        }
      }
      return copy;
    }

    if (Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(segment)) {
      throw new MongoServerError(`Cannot update array path ${path}`);
    }
    if (depth === segments.length - 1) {
      return applyLeaf(current, segment);
    }
    const exists = Object.prototype.hasOwnProperty.call(current, segment);
    const child = exists ? current[segment] : undefined;
    if (child === undefined && operator === operators.$unset) return current;
    if (child !== undefined && (child === null || typeof child !== 'object'
        || (!Array.isArray(child) && Object.getPrototypeOf(child) !== Object.prototype
          && Object.getPrototypeOf(child) !== null))) {
      if (operator === operators.$unset) return current;
      const error = new MongoServerError(`Cannot create field at ${path}`);
      if (segments.some(value => value.startsWith('$'))) error.code = 2;
      throw error;
    }
    const childContainer = child === undefined ? {} : child;
    const next = visit(
      childContainer,
      depth + 1,
      [...concretePath, segment],
    );
    if (next === childContainer) return current;
    const copy = Array.isArray(current) ? current.slice() : { ...current };
    if (Array.isArray(copy)) {
      while (copy.length < Number(segment)) copy.push(null);
    }
    copy[segment] = next;
    return copy;
  }
  return visit(document, 0, []);
}

export function applyUpdate<T extends Document>(
  document: T,
  update: Document,
  options: {
    inserting?: boolean;
    operationTime?: Date;
    filter?: Document;
    arrayFilters?: ArrayFilter[];
  } = {},
): T {
  const { inserting = false, operationTime = new Date() } = options;
  let result: Document = document;
  for (const [name, fields] of Object.entries(update)) {
    const operator = operators[name];
    if (operator.insertOnly && !inserting) continue;
    for (const [path, operand] of Object.entries(fields)) {
      result = operator.applyDocument
        ? applyDocumentPaths(result, path, operator, operand, options)
        : updatePath(result, path, operator, operand, operationTime, options);
    }
  }
  if (!inserting && !bsonValueEquals(result._id, document._id)) {
    const error = new MongoServerError('The _id field is immutable');
    error.code = 66;
    throw error;
  }
  return result as T;
}

function applyDocumentPaths(
  document: Document,
  path: string,
  operator: UpdateOperator,
  operand: unknown,
  context: ArrayUpdateContext,
): Document {
  if (!path.split('.').some(segment => segment.startsWith('$'))) {
    return operator.applyDocument!(document, path, operand);
  }

  const concretePaths: string[] = [];
  const segments = path.split('.');
  function visit(current: any, depth: number, concrete: string[]): void {
    if (depth === segments.length) {
      concretePaths.push(concrete.join('.'));
      return;
    }
    const segment = segments[depth];
    if (segment.startsWith('$')) {
      if (!Array.isArray(current)) {
        throw new MongoServerError(`The path '${path}' must exist in the document`);
      }
      for (const index of arrayIndexesForSegment(
        current,
        segment,
        context,
        concrete.join('.'),
        path,
      )!) {
        visit(current[index], depth + 1, [...concrete, String(index)]);
      }
      return;
    }
    visit(current?.[segment], depth + 1, [...concrete, segment]);
  }
  visit(document, 0, []);

  return concretePaths.reduce(
    (current, concretePath) =>
      operator.applyDocument!(current, concretePath, operand),
    document,
  );
}

export function createUpsertDocument(
  filter: Document,
  update: Document,
  options: { operationTime?: Date; arrayFilters?: ArrayFilter[] } = {},
): Document {
  validateUpdate(update, { arrayFilters: options.arrayFilters });
  const equalityFields: Document = Object.create(null);
  for (const [field, value] of Object.entries(filter)) {
    if (field.startsWith('$')) continue;
    const equality = literalEqualityValue(value);
    if (equality) equalityFields[field] = equality.value;
  }
  validateUpdate({ $set: equalityFields });
  const upsertDocument = applyUpdate<Document>({}, { $set: equalityFields }, {
    inserting: true,
    operationTime: options.operationTime,
  });
  const result = applyUpdate(upsertDocument, update, {
    inserting: true,
    operationTime: options.operationTime,
    filter,
    arrayFilters: options.arrayFilters,
  });
  if (result._id === undefined) {
    result._id = new ObjectId().toString();
  }
  return result;
}
