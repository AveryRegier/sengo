import { MongoInvalidArgumentError } from '../../errors';
import {
  equalityIndexPlan,
  getOperator,
  idLookupForQueryValue,
  membershipIndexPredicate,
  operatorExpressionEntries,
  validateOperatorExpression,
  validateQueryExpression,
} from './expr';
import { norIndexPredicates, validateNor } from './expr/logical/nor';
import { isOperatorRecord } from './expr/predicate/operator';
import type { OperatorIdLookup } from './expr/predicate/operator';

export type QueryIdLookup = OperatorIdLookup;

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
  ): [string, Record<string, unknown>] | undefined {
    if (!Array.isArray(value) || value.length === 0 ||
        value.some(clause => !isQueryObject(clause))) {
      return undefined;
    }

    const clauses = value as Record<string, any>[];
    const firstKeys = Object.keys(clauses[0]);
    if (firstKeys.length !== 1) return undefined;
    const field = firstKeys[0];
    if (field.startsWith('$')) return undefined;

    const plans = clauses.map(clause => {
      const keys = Object.keys(clause);
      return keys.length === 1 && keys[0] === field
        ? equalityIndexPlan(clause[field])
        : undefined;
    });
    if (plans.some(plan => plan === undefined || !plan.coversExpression)) return undefined;
    const values = [...new Set(plans.flatMap(plan => plan!.values))];
    return values.length > 0
      ? [field, membershipIndexPredicate(values)]
      : undefined;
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
        const indexValue = indexableOperatorValue(value, field);
        if (indexValue.residual) this.hasResidual = true;
        if (indexValue.value !== undefined) this.addField(field, indexValue.value);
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
  validateOperatorExpression(value);
}

function indexableOperatorValue(
  value: unknown,
  field: string,
): { value: unknown; residual: boolean } {
  if (!isOperatorRecord(value)) return { value, residual: false };

  let residual = false;
  const predicate: Record<string, unknown> = {};
  for (const [operatorName, operand] of operatorExpressionEntries(value)) {
    const plan = getOperator(operatorName)?.indexPredicate(value, operand, field);
    if (plan === undefined) {
      residual = true;
      continue;
    }
    residual ||= plan.residual;
    if (plan.predicate) Object.assign(predicate, plan.predicate);
  }
  return {
    value: Object.keys(predicate).length > 0 ? predicate : undefined,
    residual,
  };
}

function orIndexPredicates(
  value: unknown,
): Array<[string, Record<string, unknown>]> {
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
    const plans = clauses.map(clause => equalityIndexPlan(clause[field]));
    if (plans.some(plan => plan === undefined)) return [];
    const values = [...new Set(plans.flatMap(plan => plan!.values))];
    return values.length > 0
      ? [[field, membershipIndexPredicate(values)]]
      : [];
  });
}

function createIdLookup(value: any): QueryIdLookup | undefined {
  return idLookupForQueryValue(value);
}

function isQueryObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
