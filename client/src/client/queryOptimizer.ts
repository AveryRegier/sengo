import { MongoInvalidArgumentError } from '../errors';
import { getOperator, validateQueryExpression } from './expr';
import { getNotIndexPredicate, validateNotExpression } from './expr/not';
import { norIndexPredicates, validateNor } from './expr/nor';
import { isRegularExpression, validateRegexExpression } from './expr/regex';

export type QueryIdLookup =
  | { kind: 'values'; values: readonly unknown[] }
  | { kind: 'regex'; operand: unknown };

export class QueryPlan {
  readonly original: Readonly<Record<string, any>>;
  readonly indexQuery: Readonly<Record<string, any>>;
  readonly hasResidual: boolean;
  readonly idLookup?: QueryIdLookup;

  constructor(
    original: Record<string, any>,
    indexQuery: Record<string, any>,
    hasResidual: boolean,
  ) {
    this.original = Object.freeze({ ...original });
    this.indexQuery = Object.freeze({ ...indexQuery });
    this.hasResidual = hasResidual;
    const idLookup = createIdLookup(indexQuery._id);
    this.idLookup = idLookup === undefined ? undefined : Object.freeze(idLookup);
    Object.freeze(this);
  }
}

export class QueryOptimizer {
  static analyze(query: Record<string, any>): QueryPlan {
    validateAndExpressions(query);
    return new QueryOptimizer(query).analyze();
  }

  static fullyIndexableOrPredicate(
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

  private readonly queryForIndex: Record<string, any> = {};
  private hasResidual = false;

  private constructor(private readonly query: Record<string, any>) {}

  private analyze(): QueryPlan {
    this.addMandatoryFields(this.query);
    return new QueryPlan(this.query, this.queryForIndex, this.hasResidual);
  }

  private addMandatoryFields(clause: Record<string, any>): void {
    for (const [field, value] of Object.entries(clause)) {
      if (field === '$expr') {
        this.hasResidual = true;
      } else if (field === '$and' && Array.isArray(value)) {
        for (const nestedClause of value) {
          if (isQueryObject(nestedClause)) this.addMandatoryFields(nestedClause);
        }
      } else if (field === '$or') {
        if (QueryOptimizer.fullyIndexableOrPredicate(value) === undefined) {
          this.hasResidual = true;
        }
        for (const [candidateField, predicate] of orIndexPredicates(value)) {
          this.addField(candidateField, predicate);
        }
      } else if (field === '$nor') {
        this.hasResidual = true;
        for (const [candidateField, predicate] of norIndexPredicates(value)) {
          this.addField(candidateField, predicate);
        }
      } else {
        const indexValue = indexableOperatorValue(value);
        if (indexValue !== value) {
          this.hasResidual = true;
          if (indexValue !== undefined) this.addField(field, indexValue);
          continue;
        }
        const predicate = field === '_id' ? getNotIndexPredicate(value) : undefined;
        if (predicate) {
          const { $not, ...otherOperators } = value;
          this.hasResidual = true;
          this.addField(field, { ...predicate, ...otherOperators });
        } else if (
          isOperatorRecord(value) &&
          Object.prototype.hasOwnProperty.call(value, '$ne')
        ) {
          const { $ne, ...otherOperators } = value;
          this.hasResidual = true;
          if (Object.keys(otherOperators).length > 0) this.addField(field, otherOperators);
        } else if (isOperatorRecord(value) && getNotIndexPredicate(value)) {
          this.hasResidual = true;
        } else {
          this.addField(field, value);
        }
      }
    }
  }

  private addField(field: string, value: any): void {
    if (!Object.prototype.hasOwnProperty.call(this.queryForIndex, field)) {
      this.queryForIndex[field] = value;
      return;
    }

    const existing = this.queryForIndex[field];
    if (
      isOperatorRecord(existing) &&
      isOperatorRecord(value) &&
      Object.keys(value).every(operator =>
        !Object.prototype.hasOwnProperty.call(existing, operator))
    ) {
      this.queryForIndex[field] = { ...existing, ...value };
    } else {
      this.hasResidual = true;
    }
  }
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

function equalityIndexValues(value: unknown): unknown[] | undefined {
  if (isIndexableEqualityValue(value)) return [value];
  if (!isOperatorRecord(value)) return undefined;
  if (
    Object.prototype.hasOwnProperty.call(value, '$eq') &&
    isIndexableEqualityValue(value.$eq)
  ) {
    return [value.$eq];
  }
  if (
    Array.isArray(value.$in) &&
    value.$in.length > 0 &&
    value.$in.every(isIndexableEqualityValue)
  ) {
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

function createIdLookup(value: any): QueryIdLookup | undefined {
  if (value === undefined || value === null || isRegularExpression(value)) {
    const regex = idRegexOperand(value);
    return regex !== undefined ? { kind: 'regex', operand: regex } : undefined;
  }
  if (Array.isArray(value)) return undefined;
  if (typeof value !== 'object') {
    return { kind: 'values', values: Object.freeze([value]) };
  }

  if (Object.prototype.hasOwnProperty.call(value, '$eq')) {
    const operand = value.$eq;
    return operand !== undefined && operand !== null && !isRegularExpression(operand)
      ? { kind: 'values', values: Object.freeze([operand]) }
      : undefined;
  }
  if (
    Array.isArray(value.$in) &&
    value.$in.every((operand: unknown) =>
      operand !== undefined && operand !== null && !isRegularExpression(operand))
  ) {
    return { kind: 'values', values: Object.freeze([...value.$in]) };
  }
  const regex = idRegexOperand(value);
  if (regex !== undefined) return { kind: 'regex', operand: regex };
  if (Object.keys(value).some(key => key.startsWith('$'))) return undefined;
  return { kind: 'values', values: Object.freeze([value]) };
}

function idRegexOperand(value: any): any {
  if (isRegularExpression(value)) return value;
  if (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    value.$regex !== undefined
  ) {
    return { pattern: value.$regex, options: value.$options };
  }
  return undefined;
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
