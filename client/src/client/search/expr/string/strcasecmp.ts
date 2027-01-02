import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { StringArgumentsOperator } from './compatibilityArguments';
import { requireString } from './operator';

class StrcasecmpExpressionOperator extends StringArgumentsOperator {
  readonly name = '$strcasecmp';

  protected arguments(operand: unknown): unknown[] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(16020, 'Expression $strcasecmp takes exactly 2 arguments');
    }
    return operand;
  }

  protected evaluateArguments(args: unknown[], context: ExpressionContext): unknown {
    const [left, right] = args.map(value => context.evaluate(value));
    if (left == null || right == null) return null;
    requireString(left, this.name, 34471);
    requireString(right, this.name, 34472);
    const a = left.toLowerCase();
    const b = right.toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  }
}

export const strcasecmpExpressionOperator = new StrcasecmpExpressionOperator();
