import { BaseOperator } from './operator';
import { EqOperator } from './comparison/eq';
import { NeOperator } from './comparison/ne';
import { GtOperator } from './comparison/gt';
import { GteOperator } from './comparison/gte';
import { LtOperator } from './comparison/lt';
import { LteOperator } from './comparison/lte';
import { InOperator } from './in';
import { NinOperator } from './nin';
import { ExistsOperator } from './exists';
import { NotOperator } from './logical/not';
import { AllOperator } from './all';
import { SizeOperator } from './size';
import { ElemMatchOperator } from './elemMatch';
import { TypeOperator } from './type';
import { RegexOperator } from './regex';
import { ModOperator } from './mod';
import { QueryExpressionEvaluator } from './queryExpression';
import {
  isOperatorRecord,
  type EqualityIndexPlan,
  type FieldPathMatchContext,
  type OperatorIdLookup,
} from './operator';
import { normalizeRegexExpression, validateRegexExpression } from './regex';

export {
  BaseOperator,
  EqOperator,
  NeOperator,
  GtOperator,
  GteOperator,
  LtOperator,
  LteOperator,
  InOperator,
  NinOperator,
  ExistsOperator,
  NotOperator,
  AllOperator,
  SizeOperator,
  ElemMatchOperator,
  TypeOperator,
  RegexOperator,
  ModOperator,
};

const operatorRegistry: Record<string, BaseOperator> = {
  $eq: new EqOperator(),
  $ne: new NeOperator(),
  $gt: new GtOperator(),
  $gte: new GteOperator(),
  $lt: new LtOperator(),
  $lte: new LteOperator(),
  $in: new InOperator(),
  $nin: new NinOperator(),
  $exists: new ExistsOperator(),
  $not: new NotOperator(getOperator),
  $all: new AllOperator(getOperator),
  $size: new SizeOperator(),
  $elemMatch: new ElemMatchOperator(getOperator),
  $type: new TypeOperator(),
  $regex: new RegexOperator(),
  $mod: new ModOperator(),
};

export function getOperator(op: string): BaseOperator | undefined {
  return operatorRegistry[op];
}

export function operatorExpressionEntries(
  expression: Record<string, unknown>,
): Array<[string, unknown]> {
  return Object.entries(expression).filter(
    ([name]) => name.startsWith('$') && name !== '$options',
  );
}

export function validateOperatorExpression(expression: Record<string, unknown>): void {
  validateRegexExpression(expression);
  for (const [name, operand] of operatorExpressionEntries(expression)) {
    getOperator(name)?.validateExpression(expression, operand);
  }
}

export function matchesOperatorExpression(
  foundValue: unknown,
  expression: Record<string, unknown>,
  fieldKey?: string,
): boolean {
  validateOperatorExpression(expression);
  return normalizeRegexExpression(expression).every(([name, operand]) => {
    const operator = getOperator(name);
    return operator?.match(foundValue, operand, fieldKey) === true;
  });
}

export function matchesFieldPathExpression(
  context: FieldPathMatchContext,
  expression: Record<string, unknown>,
  fieldKey?: string,
): boolean {
  validateOperatorExpression(expression);
  return normalizeRegexExpression(expression).every(([name, operand]) => {
    const operator = getOperator(name);
    return operator?.matchFieldPath(context, operand, fieldKey) === true;
  });
}

export function matchesQueryValue(
  foundValue: unknown,
  queryValue: unknown,
  fieldKey?: string,
): boolean {
  if (isOperatorRecord(queryValue)) {
    return matchesOperatorExpression(foundValue, queryValue, fieldKey);
  }
  if (queryValue instanceof RegExp) {
    return getOperator('$regex')?.match(foundValue, queryValue, fieldKey) === true;
  }
  return getOperator('$eq')?.match(foundValue, queryValue, fieldKey) === true;
}

export function equalityIndexPlan(value: unknown): EqualityIndexPlan | undefined {
  if (!isOperatorRecord(value)) {
    return getOperator('$eq')?.equalityIndexPlan(value);
  }

  const plans = operatorExpressionEntries(value)
    .map(([name, operand]) => getOperator(name)?.equalityIndexPlan(operand));
  const usable = plans.find(plan => plan !== undefined);
  if (!usable || plans.some(plan => plan === undefined)) {
    return usable ? { ...usable, coversExpression: false } : undefined;
  }
  const values = [...new Set(plans.flatMap(plan => plan!.values))];
  return {
    values,
    coversExpression: plans.length === 1 && plans[0]!.coversExpression,
  };
}

export function literalEqualityValue(
  value: unknown,
): { value: unknown } | undefined {
  if (!isOperatorRecord(value)) {
    return getOperator('$eq')?.literalEqualityValue(value);
  }
  const entries = operatorExpressionEntries(value);
  if (entries.length !== 1) return undefined;
  return getOperator(entries[0][0])?.literalEqualityValue(entries[0][1]);
}

export function membershipIndexPredicate(
  values: unknown[],
): Record<string, unknown> {
  const operator = getOperator('$in');
  return operator === undefined ? {} : { [operator.name]: values };
}

export function idLookupForQueryValue(value: unknown): OperatorIdLookup | undefined {
  if (value instanceof RegExp) {
    return getOperator('$regex')?.idLookup(value);
  }
  if (!isOperatorRecord(value)) {
    return getOperator('$eq')?.idLookup(value);
  }

  const lookups = operatorExpressionEntries(value)
    .map(([name, operand]) => getOperator(name)?.idLookup(operand, value));
  return lookups.find(lookup => lookup?.kind === 'values') ??
    lookups.find(lookup => lookup?.kind === 'regex');
}

const queryExpressionEvaluator = new QueryExpressionEvaluator(getOperator);

export function evaluateQueryExpression(
  document: Record<string, unknown>,
  expression: unknown,
): unknown {
  return queryExpressionEvaluator.evaluate(document, expression);
}

export function validateQueryExpression(expression: unknown): void {
  queryExpressionEvaluator.validate(expression);
}

export function matchesQueryExpression(
  document: Record<string, unknown>,
  expression: unknown,
): boolean {
  return queryExpressionEvaluator.matches(document, expression);
}
