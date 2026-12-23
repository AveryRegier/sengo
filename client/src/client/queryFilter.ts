import { MongoInvalidArgumentError } from '../errors';
import type { WithId } from '../types';
import { evaluateFieldPathComparison } from './expression';
import { getOperator, matchesQueryExpression, validateQueryExpression } from './expr';
import { getNotIndexPredicate, validateNotExpression } from './expr/not';
import { matchesNor, norIndexPredicates, validateNor } from './expr/nor';
import { validateRegexExpression } from './expr/regex';

export function matchesDocument(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, value]) => match(doc, key, value));
}

export function filterMatchingDocuments<T>(docs: WithId<T>[], query: Record<string, any>): WithId<T>[] {
  return docs.filter((parsed: Record<string, any>) => {
    if (parsed && typeof parsed === 'object' && parsed._id !== undefined) {
      return matchesDocument(parsed, query);
    }
    return false;
  });
}

export type QueryAnalysis = {
  original: Record<string, any>;
  indexQuery: Record<string, any>;
  hasResidual: boolean;
};

export function analyzeQuery(query: Record<string, any>): QueryAnalysis {
  validateAndExpressions(query);
  const queryForIndex: Record<string, any> = {};
  // Tracks whether there are any residual filters that cannot be used for 
  // index optimization by the index query itself and must be applied post-load
  let hasResidual = false;

  const addField = (field: string, value: any) => {
    if (!Object.prototype.hasOwnProperty.call(queryForIndex, field)) {
      queryForIndex[field] = value;
      return;
    }

    const existing = queryForIndex[field];
    if (
      isOperatorRecord(existing) &&
      isOperatorRecord(value) &&
      Object.keys(value).every(operator => !Object.prototype.hasOwnProperty.call(existing, operator))
    ) {
      queryForIndex[field] = { ...existing, ...value };
    } else {
      hasResidual = true;
    }
  };

  const addMandatoryFields = (clause: Record<string, any>) => {
    for (const [field, value] of Object.entries(clause)) {
      if (field === '$expr') {
        hasResidual = true;
      } else if (field === '$and' && Array.isArray(value)) {
        for (const nestedClause of value) {
          if (isQueryObject(nestedClause)) {
            addMandatoryFields(nestedClause);
          }
        }
      } else if (field === '$or') {
        if (getFullyIndexableOrPredicate(value) === undefined) {
          hasResidual = true;
        }
        for (const [candidateField, predicate] of orIndexPredicates(value)) {
          addField(candidateField, predicate);
        }
      } else if (field === '$nor') {
        hasResidual = true;
        for (const [candidateField, predicate] of norIndexPredicates(value)) {
          addField(candidateField, predicate);
        }
      } else {
        const indexValue = indexableOperatorValue(value);
        if (indexValue !== value) {
          hasResidual = true;
          if (indexValue !== undefined) addField(field, indexValue);
          continue;
        }
        const predicate = field === '_id' ? getNotIndexPredicate(value) : undefined;
        if (predicate) {
          const { $not, ...otherOperators } = value;
          hasResidual = true;
          addField(field, { ...predicate, ...otherOperators });
        } else if (isOperatorRecord(value) && Object.prototype.hasOwnProperty.call(value, '$ne')) {
          const { $ne, ...otherOperators } = value;
          hasResidual = true;
          if (Object.keys(otherOperators).length > 0) addField(field, otherOperators);
        } else if (isOperatorRecord(value) && getNotIndexPredicate(value)) {
          hasResidual = true;
        } else {
          addField(field, value);
        }
      }
    }
  };

  addMandatoryFields(query);
  return { original: query, indexQuery: queryForIndex, hasResidual };
}

export function getQueryForIndex(query: Record<string, any>): Record<string, any> {
  return analyzeQuery(query).indexQuery;
}

function validateAndExpressions(query: Record<string, any>): void {
  for (const [field, value] of Object.entries(query)) {
    if (field === '$expr') {
      validateQueryExpression(value);
    } else if (field === '$nor') {
      validateNor(value);
      for (const clause of value) validateAndExpressions(clause);
    } else if (field === '$and') {
      if (!Array.isArray(value) || value.length === 0) {
        throw new MongoInvalidArgumentError('$and requires a non-empty array of query expressions');
      }
      for (const clause of value) {
        if (!isQueryObject(clause)) {
          throw new MongoInvalidArgumentError('$and expressions must be query objects');
        }
        validateAndExpressions(clause);
      }
    } else if (field === '$or' && Array.isArray(value)) {
      for (const clause of value) {
        if (isQueryObject(clause)) validateAndExpressions(clause);
      }
    } else {
      validateFieldExpression(value);
    }
  }
}

function validateFieldExpression(value: unknown): void {
  if (!isOperatorRecord(value)) return;

  validateRegexExpression(value);
  for (const [operatorName, operand] of Object.entries(value)) {
    if (operatorName === '$options') continue;
    const operator = getOperator(operatorName);
    if (operatorName !== '$regex') operator?.validate(operand);
    if (operatorName === '$not') {
      validateNotExpression(operand);
      validateFieldExpression(operand);
    }
  }
}

function indexableOperatorValue(value: unknown): unknown {
  if (!isOperatorRecord(value)) return value;

  const entries = Object.entries(value).filter(([operatorName]) =>
    !operatorRequiresPostLoad(operatorName, value[operatorName]),
  );
  if (entries.length === Object.keys(value).length) return value;
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries);
}

function orIndexPredicates(value: unknown): Array<[string, { $in: unknown[] }]> {
  if (!Array.isArray(value) || value.length === 0 ||
      value.some(clause => !isQueryObject(clause))) {
    return [];
  }

  const clauses = value as Record<string, any>[];
  const commonFields = Object.keys(clauses[0]).filter(field =>
    !field.startsWith('$') &&
    clauses.every(clause => Object.prototype.hasOwnProperty.call(clause, field)),
  );

  return commonFields.flatMap(field => {
    const valuesByClause = clauses.map(clause => equalityIndexValues(clause[field]));
    if (valuesByClause.some(values => values === undefined)) return [];
    const values = [...new Set(valuesByClause.flat() as unknown[])];
    return values.length > 0 ? [[field, { $in: values }] as [string, { $in: unknown[] }]] : [];
  });
}

export function getFullyIndexableOrPredicate(
  value: unknown,
): [string, { $in: unknown[] }] | undefined {
  if (!Array.isArray(value) || value.length === 0 ||
      value.some(clause => !isQueryObject(clause))) {
    return undefined;
  }

  const clauses = value as Record<string, any>[];
  const firstKeys = Object.keys(clauses[0]);
  if (firstKeys.length !== 1) return undefined;
  const field = firstKeys[0];
  if (field.startsWith('$')) return undefined;

  const valuesByClause = clauses.map(clause => {
    const keys = Object.keys(clause);
    return keys.length === 1 && keys[0] === field
      ? equalityIndexValues(clause[field])
      : undefined;
  });
  if (valuesByClause.some(values => values === undefined)) return undefined;
  const values = [...new Set(valuesByClause.flat() as unknown[])];
  return values.length > 0 ? [field, { $in: values }] : undefined;
}

function equalityIndexValues(value: unknown): unknown[] | undefined {
  if (isIndexableEqualityValue(value)) return [value];
  if (!isOperatorRecord(value)) return undefined;
  if (Object.prototype.hasOwnProperty.call(value, '$eq') &&
      isIndexableEqualityValue(value.$eq)) {
    return [value.$eq];
  }
  if (Array.isArray(value.$in) &&
      value.$in.length > 0 &&
      value.$in.every(isIndexableEqualityValue)) {
    return value.$in;
  }
  return undefined;
}

function isIndexableEqualityValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  return typeof value !== 'object' && !Array.isArray(value);
}

function operatorRequiresPostLoad(name: string, operand: unknown): boolean {
  const operator = getOperator(name);
  if (operator?.requiresPostLoad(operand)) return true;
  if (name !== '$not') return false;
  if (operand instanceof RegExp) return true;
  if (!isOperatorRecord(operand)) return false;
  return Object.entries(operand).some(([nestedName, nestedOperand]) =>
    nestedName === '$regex' || operatorRequiresPostLoad(nestedName, nestedOperand),
  );
}

function isOperatorRecord(value: any): value is Record<string, any> {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every(key => key.startsWith('$'));
}

function isQueryObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function match(parsed: Record<string, any>, key: string, value: any): unknown {
  if (key === '$expr') {
    return matchesQueryExpression(parsed, value);
  }
  if (key === '$and') {
    return matchesAndArray(parsed, value);
  }
  if (value?.$or) {
    return matchesOrArray(parsed, value.$or);
  }
  if (key === '$or') {
    return matchesOrArray(parsed, value);
  }
  if (key === '$nor') {
    validateNor(value);
    return matchesNor(parsed, value, matchesDocument);
  }
  return evaluateFieldPathComparison(parsed, key, value);
}

function matchesAndArray(parsed: Record<string, any>, arr: unknown): boolean {
  if (!Array.isArray(arr) || arr.length === 0) {
    throw new MongoInvalidArgumentError('$and requires a non-empty array of query expressions');
  }
  return arr.every((condition: unknown) => {
    if (!isQueryObject(condition)) {
      throw new MongoInvalidArgumentError('$and expressions must be query objects');
    }
    return matchesDocument(parsed, condition);
  });
}

function matchesOrArray(parsed: Record<string, any>, arr: unknown): boolean {
  if (!Array.isArray(arr)) return false;
  return arr.some((condition: Record<string, any>) => matchesDocument(parsed, condition));
}
