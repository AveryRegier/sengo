import { MongoInvalidArgumentError } from '../errors';
import type { WithId } from '../types';
import { evaluateFieldPathComparison } from './expression';
import { matchesQueryExpression } from './expr';
import { matchesNor, validateNor } from './expr/nor';
import { QueryOptimizer, type QueryPlan } from './queryOptimizer';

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

export type QueryAnalysis = QueryPlan;

export function analyzeQuery(query: Record<string, any>): QueryAnalysis {
  return QueryOptimizer.analyze(query);
}

export function getQueryForIndex(query: Record<string, any>): Record<string, any> {
  return { ...analyzeQuery(query).indexQuery };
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
