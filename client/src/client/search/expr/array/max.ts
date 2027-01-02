import type { ExpressionContext } from '../expressionOperator';
import { compareUnknown } from './operator';
import { AggregateExpressionOperator } from './aggregate';

class MaxExpressionOperator extends AggregateExpressionOperator {
  constructor() {
    super('$max');
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const candidates = this.values(operand, context).filter(value => value != null);
    if (candidates.length === 0) return null;
    return candidates.reduce((selected, value) =>
      compareUnknown(value, selected) > 0 ? value : selected,
    );
  }
}

export const maxExpressionOperator = new MaxExpressionOperator();
