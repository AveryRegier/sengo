import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './operator';
import type { ExpressionContext } from '../expressionOperator';
import { LogicalExpressionOperator } from './expressionOperator';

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

class OrExpressionOperator extends LogicalExpressionOperator {
  constructor() {
    super({ name: '$or' });
  }

  evaluate(operand: unknown, context: ExpressionContext): boolean {
    return this.children(operand).some(expression =>
      Boolean(context.evaluate(expression)),
    );
  }
}

export const orExpressionOperator = new OrExpressionOperator();
