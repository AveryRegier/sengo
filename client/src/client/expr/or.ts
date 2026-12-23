import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './documentOperator';

export class OrDocumentOperator extends ArrayDocumentOperator {
  readonly name = '$or';

  match(
    document: QueryDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher,
  ): boolean {
    if (!Array.isArray(operand)) return false;
    return operand.some(condition =>
      this.isQuery(condition) && matchesDocument(document, condition),
    );
  }

  private isQuery(value: unknown): value is QueryDocument {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
}
