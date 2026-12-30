import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './operator';

export class AndDocumentOperator extends ArrayDocumentOperator {
  readonly name = '$and';

  protected evaluateClauses(
    document: QueryDocument,
    clauses: QueryDocument[],
    matchesDocument: DocumentMatcher,
  ): boolean {
    return clauses.every(clause => matchesDocument(document, clause));
  }
}
