import { MongoInvalidArgumentError, MongoNotImplementedError } from '../../../../errors';
import { getOperator, operatorExpressionEntries, validateOperatorExpression } from '../index';
import { getNotIndexPredicate } from '../predicate/not';
import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './operator';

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
  for (const [name] of operatorExpressionEntries(value)) {
    if (!name.startsWith('$')) continue;
    if (!getOperator(name)) {
      throw new MongoNotImplementedError(`Operator ${name} in $nor is not implemented in Sengo`);
    }
  }
  validateOperatorExpression(value);
}

export function matchesNor(doc: Query, clauses: Query[], matchesDocument: (doc: Query, query: Query) => boolean): boolean {
  return clauses.every(clause => !matchesDocument(doc, clause));
}

export class NorDocumentOperator extends ArrayDocumentOperator {
  readonly name = '$nor';

  match(
    document: QueryDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher,
  ): boolean {
    validateNor(operand);
    return super.match(document, operand, matchesDocument);
  }

  protected evaluateClauses(
    document: QueryDocument,
    clauses: QueryDocument[],
    matchesDocument: DocumentMatcher,
  ): boolean {
    return matchesNor(document, clauses, matchesDocument);
  }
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
