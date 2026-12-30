import {
  ArrayDocumentOperator,
  type DocumentMatcher,
  type QueryDocument,
} from './operator';
import type { ExpressionContext } from '../expressionOperator';
import { LogicalExpressionOperator } from './expressionOperator';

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

class AndExpressionOperator extends LogicalExpressionOperator {
  constructor() {
    super({ name: '$and' });
  }

  evaluate(operand: unknown, context: ExpressionContext): boolean {
    return this.children(operand).every(expression =>
      Boolean(context.evaluate(expression)),
    );
  }
}

export const andExpressionOperator = new AndExpressionOperator();
