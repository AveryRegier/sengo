import { matchesQueryExpression } from './index';
import type {
  DocumentOperator,
  QueryDocument,
} from './documentOperator';

export class ExprDocumentOperator implements DocumentOperator {
  readonly name = '$expr';

  match(document: QueryDocument, operand: unknown): boolean {
    return matchesQueryExpression(document, operand);
  }
}
