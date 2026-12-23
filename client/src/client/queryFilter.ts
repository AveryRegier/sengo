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
        hasResidual = true;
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
  if (Object.prototype.hasOwnProperty.call(query, '$or')) {
    queryForIndex.$or = query.$or;
  }
  if (containsInequality(query)) {
    for (const field of Object.keys(queryForIndex)) {
      if (field !== '_id') delete queryForIndex[field];
    }
    hasResidual = true;
  }
  return { original: query, indexQuery: queryForIndex, hasResidual };
}

function containsInequality(query: Record<string, any>): boolean {
  return Object.entries(query).some(([field, value]) => {
    if (field === '$expr') return false;
    if (field === '$and' || field === '$or' || field === '$nor') {
      return Array.isArray(value) && value.some(clause => isQueryObject(clause) && containsInequality(clause));
    }
    if (!isOperatorRecord(value)) return false;
    return Object.prototype.hasOwnProperty.call(value, '$ne') ||
      (isOperatorRecord(value.$not) && Object.prototype.hasOwnProperty.call(value.$not, '$ne'));
  });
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
