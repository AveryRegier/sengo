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
    return super.match(document, operand, matchesDocument);
  }

  protected evaluateClauses(
    document: QueryDocument,
    clauses: QueryDocument[],
    matchesDocument: DocumentMatcher,
  ): boolean {
    return clauses.some(clause => matchesDocument(document, clause));
  }
}
