import type { WithId } from '../../types';
import { evaluateFieldPathComparison } from './expression';
import { getDocumentOperatorForEntry } from './expr/logical';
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

function match(parsed: Record<string, any>, key: string, value: any): boolean {
  const entry = getDocumentOperatorForEntry(key, value);
  if (entry) {
    return entry.operator.match(parsed, entry.operand, matchesDocument);
  }
  return evaluateFieldPathComparison(parsed, key, value);
}
