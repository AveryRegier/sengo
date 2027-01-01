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
import { validateQueryClauses } from './expr/logical/operator';
import { isOperatorRecord } from './expr/predicate/operator';
import type {
  IndexEffect,
  OperatorIdLookup,
  SelectedIndexEffectContext,
} from './expr/predicate/operator';
import { uniqueBsonValues } from '../../util/bsonValue';

export type QueryIdLookup = OperatorIdLookup;

export class QueryPlan {
  readonly original: Readonly<Record<string, any>>;
  readonly indexQuery: Readonly<Record<string, any>>;
  readonly mandatoryIndexQuery: Readonly<Record<string, any>>;
  readonly hasResidual: boolean;
  readonly idLookup?: QueryIdLookup;

  constructor(
    original: Record<string, any>,
    indexQuery: Record<string, any>,
    mandatoryIndexQuery: Record<string, any>,
    hasResidual: boolean,
  ) {
    this.original = Object.freeze({ ...original });
    this.indexQuery = Object.freeze({ ...indexQuery });
    this.mandatoryIndexQuery = Object.freeze({ ...mandatoryIndexQuery });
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
    const values = uniqueBsonValues(plans.flatMap(plan => plan!.values));
    return values.length > 0
      ? [field, membershipIndexPredicate(values)]
      : undefined;
  }

  static indexEffectForExpression(
    fieldKey: string,
    expression: Record<string, unknown>,
    operatorName: string,
    queryValue: unknown,
    indexValue: unknown,
    selectedIndex?: SelectedIndexEffectContext,
  ): IndexEffect {
    const operator = getOperator(operatorName);
    if (!operator) return { kind: 'none' };
    return operator.indexEffect({
      fieldKey,
      expression,
      queryValue,
      appliedAtIndex: operator.appliedAtIndex(indexValue, queryValue),
      indexPrefilterNote: operator.indexPrefilterNote(indexValue, expression),
      selectedIndex,
    });
  }

  static hasExactIndexProof(
    query: Record<string, unknown>,
    indexPredicates: Record<string, unknown>,
    selectedIndex:
      | SelectedIndexEffectContext
      | readonly SelectedIndexEffectContext[],
  ): boolean {
    const selectedIndexes = Array.isArray(selectedIndex)
      ? selectedIndex
      : [selectedIndex];
    const fields = Object.entries(query);
    if (fields.length === 0) {
      return selectedIndexes.some(index =>
        index.documentCoverageComplete
      );
    }

    return fields.every(([field, value]) => {
      if (field === '$and' && Array.isArray(value)) {
        return value.every(clause =>
          clause !== null &&
          typeof clause === 'object' &&
          !Array.isArray(clause) &&
          this.hasExactIndexProof(
            clause as Record<string, unknown>,
            indexPredicates,
            selectedIndexes,
          )
        );
      }
      const indexContext = selectedIndexes.find(index =>
        index.fields.includes(field)
      );
      if (!indexContext) return false;
      if (isOperatorRecord(value)) {
        const entries = operatorExpressionEntries(value);
        return entries.length > 0 && entries.every(([name, operand]) =>
          this.indexEffectForExpression(
            field,
            value,
            name,
            operand,
            indexPredicates[field],
            indexContext,
          ).kind === 'exact'
        );
      }

      if (!Object.prototype.hasOwnProperty.call(indexPredicates, field)) {
        return false;
      }
      const name = value instanceof RegExp ? '$regex' : '$eq';
      return this.indexEffectForExpression(
        field,
        {},
        name,
        value,
        { [name]: value },
        indexContext,
      ).kind === 'exact';
    });
  }

  private readonly queryForIndex: Record<string, any> = {};
  private hasResidual = false;

  private constructor(private readonly query: Record<string, any>) {}

  private analyze(): QueryPlan {
    this.addMandatoryFields(this.query);
    return new QueryPlan(
      this.query,
      this.queryForIndex,
      collectMandatoryIndexQuery(this.query),
      this.hasResidual,
    );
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

function collectMandatoryIndexQuery(
  query: Record<string, any>,
): Record<string, any> {
  const result: Record<string, any> = {};
  collectMandatoryIndexFields(query, result);
  return result;
}

function collectMandatoryIndexFields(
  clause: Record<string, any>,
  target: Record<string, any>,
): void {
  for (const [field, value] of Object.entries(clause)) {
    if (field === '$and' && Array.isArray(value)) {
      for (const nestedClause of value) {
        if (isQueryObject(nestedClause)) {
          collectMandatoryIndexFields(nestedClause, target);
        }
      }
      continue;
    }
    if (field.startsWith('$')) continue;
    const indexValue = indexableOperatorValue(value, field);
    if (indexValue.value === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(target, field)) {
      target[field] = indexValue.value;
      continue;
    }
    const existing = target[field];
    if (
      isOperatorRecord(existing) &&
      isOperatorRecord(indexValue.value) &&
      Object.keys(indexValue.value).every(operator =>
        !Object.prototype.hasOwnProperty.call(existing, operator))
    ) {
      target[field] = { ...existing, ...indexValue.value };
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
      const clauses = validateQueryClauses('$and', value);
      for (const clause of clauses) {
        validateAndExpressions(clause);
      }
    } else if (field === '$or') {
      const clauses = validateQueryClauses('$or', value);
      for (const clause of clauses) {
        validateAndExpressions(clause);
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
    const values = uniqueBsonValues(plans.flatMap(plan => plan!.values));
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
