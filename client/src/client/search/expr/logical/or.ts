import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './operator';

export class OrDocumentOperator extends ArrayDocumentOperator {
  readonly name = '$or';

  match(
    document: QueryDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher,
  ): boolean {
    if (!Array.isArray(operand) || operand.length === 0) return false;
    const clauses = operand.filter(isQueryDocument);
    return this.evaluateClauses(document, clauses, matchesDocument);
  }

  protected evaluateClauses(
    document: QueryDocument,
    clauses: QueryDocument[],
    matchesDocument: DocumentMatcher,
  ): boolean {
    return clauses.some(clause => matchesDocument(document, clause));
  }
}

function isQueryDocument(value: unknown): value is QueryDocument {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
