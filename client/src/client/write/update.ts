import { isDeepStrictEqual } from 'node:util';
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
  expandArrayUpdatePaths,
  validateArrayUpdatePaths,
  type ArrayFilter,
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
): Document {
  if (!operator.apply) {
    throw new MongoServerError('Update operator requires document-level application');
  }
  const apply = operator.apply;
  const segments = path.split('.');
  function visit(current: any, depth: number): any {
    const segment = segments[depth];
    if (Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(segment)) {
      throw new MongoServerError(`Cannot update array path ${path}`);
    }
    const exists = Object.prototype.hasOwnProperty.call(current, segment);
    if (depth === segments.length - 1) {
      const change = apply(current[segment], operand, exists, { operationTime });
      if (change.unchanged) return current;
      if (change.remove && !exists) return current;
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
    const child = exists ? current[segment] : undefined;
    if (child === undefined && operator === operators.$unset) return current;
    if (child !== undefined && (child === null || typeof child !== 'object'
        || (!Array.isArray(child) && Object.getPrototypeOf(child) !== Object.prototype
          && Object.getPrototypeOf(child) !== null))) {
      if (operator === operators.$unset) return current;
      throw new MongoServerError(`Cannot create field at ${path}`);
    }
    const childContainer = child === undefined ? {} : child;
    const next = visit(childContainer, depth + 1);
    if (next === childContainer) return current;
    const copy = Array.isArray(current) ? current.slice() : { ...current };
    if (Array.isArray(copy)) {
      while (copy.length < Number(segment)) copy.push(null);
    }
    copy[segment] = next;
    return copy;
  }
  return visit(document, 0);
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
      const paths = expandArrayUpdatePaths(result, path, options);
      for (const concretePath of paths) {
        result = operator.applyDocument
          ? operator.applyDocument(result, concretePath, operand)
          : updatePath(result, concretePath, operator, operand, operationTime);
      }
    }
  }
  if (!inserting && !isDeepStrictEqual(result._id, document._id)) {
    const error = new MongoServerError('The _id field is immutable');
    error.code = 66;
    throw error;
  }
  return result as T;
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
