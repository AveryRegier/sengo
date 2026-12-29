import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './documentOperator';

export class AndDocumentOperator extends ArrayDocumentOperator {
  readonly name = '$and';

  match(
    document: QueryDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher,
  ): boolean {
    return this.clauses(operand).every(clause => matchesDocument(document, clause));
  }
}
