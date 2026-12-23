import { MongoInvalidArgumentError, MongoNotImplementedError } from '../../errors';
import { getOperator } from './index';
import { getNotIndexPredicate, validateNotExpression } from './not';
import { validateRegexExpression } from './regex';

type Query = Record<string, any>;

export function validateNor(value: unknown): asserts value is Query[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new MongoInvalidArgumentError('$nor requires a non-empty array of query expressions');
  }
  if (value.some(clause => clause === null || typeof clause !== 'object' || Array.isArray(clause))) {
    throw new MongoInvalidArgumentError('$nor expressions must be query objects');
  }
  for (const clause of value) validateSupportedClause(clause);
}

function validateSupportedClause(clause: Query): void {
  for (const [field, value] of Object.entries(clause)) {
    if (field.startsWith('$')) {
      if (field !== '$and' && field !== '$or' && field !== '$nor') {
        throw new MongoNotImplementedError(`Operator ${field} in $nor is not implemented in Sengo`);
      }
      if (!Array.isArray(value) || value.length === 0) {
        throw new MongoInvalidArgumentError(`${field} requires a non-empty array of query expressions`);
      }
      for (const nested of value) {
        if (!nested || typeof nested !== 'object' || Array.isArray(nested)) {
          throw new MongoInvalidArgumentError(`${field} expressions must be query objects`);
        }
        validateSupportedClause(nested);
      }
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      validateSupportedOperators(value);
    }
  }
}

function validateSupportedOperators(value: Query): void {
  validateRegexExpression(value);
  for (const [operator, operand] of Object.entries(value)) {
    if (operator === '$options') continue;
    if (!operator.startsWith('$')) continue;
    if (!getOperator(operator)) {
      throw new MongoNotImplementedError(`Operator ${operator} in $nor is not implemented in Sengo`);
    }
    if (operator === '$not') {
      validateNotExpression(operand);
      if (
        operand !== null &&
        typeof operand === 'object' &&
        !(operand instanceof RegExp) &&
        Object.prototype.hasOwnProperty.call(operand, '$not')
      ) {
        throw new MongoInvalidArgumentError('$not does not support operator $not in Sengo');
      }
      if (operand !== null && typeof operand === 'object' && !(operand instanceof RegExp)) {
        validateSupportedOperators(operand);
      }
    }
  }
}

export function matchesNor(doc: Query, clauses: Query[], matchesDocument: (doc: Query, query: Query) => boolean): boolean {
  return clauses.every(clause => !matchesDocument(doc, clause));
}

export function norIndexPredicates(clauses: Query[]): Array<[string, { $eq: string | number | boolean }]> {
  const predicates: Array<[string, { $eq: string | number | boolean }]> = [];
  for (const clause of clauses) {
    const fields = Object.entries(clause);
    if (fields.length !== 1) continue;
    const [field, value] = fields[0];
    if (field !== '_id') continue;
    const predicate = getNotIndexPredicate({ $not: value });
    if (predicate) predicates.push([field, predicate]);
  }
  return predicates;
}
