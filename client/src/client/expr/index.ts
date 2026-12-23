import { BaseOperator } from './operator';
import { EqOperator } from './eq';
import { NeOperator } from './ne';
import { GtOperator } from './gt';
import { GteOperator } from './gte';
import { LtOperator } from './lt';
import { LteOperator } from './lte';
import { InOperator } from './in';
import { NinOperator } from './nin';
import { ExistsOperator } from './exists';
import { NotOperator } from './not';
import { AllOperator } from './all';
import { SizeOperator } from './size';
import { ElemMatchOperator } from './elemMatch';
import { TypeOperator } from './type';
import { RegexOperator } from './regex';
import { QueryExpressionEvaluator } from './queryExpression';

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
};

export function getOperator(op: string): BaseOperator | undefined {
  return operatorRegistry[op];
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
