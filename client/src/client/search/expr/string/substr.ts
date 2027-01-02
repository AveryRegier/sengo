import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { byteIndex, StringArgumentsOperator } from './compatibilityArguments';
import { requireString } from './operator';

class SubstrExpressionOperator extends StringArgumentsOperator {
  readonly name = '$substr';

  protected arguments(operand: unknown): unknown[] {
    if (!Array.isArray(operand) || operand.length !== 3) {
      throw expressionError(16020, 'Expression $substr takes exactly 3 arguments');
    }
    return operand;
  }

  protected evaluateArguments(args: unknown[], context: ExpressionContext): unknown {
    const [input, start, length] = args.map(value => context.evaluate(value));
    if (input == null) return '';
    requireString(input, this.name, 16007);
    const offset = byteIndex(start, 50752);
    if (typeof length !== 'number' || !Number.isInteger(length)) {
      throw expressionError(50753, 'length must be an integer');
    }
    const bytes = Buffer.from(input, 'utf8');
    return bytes.subarray(offset, length < 0 ? undefined : offset + length).toString('utf8');
  }
}

export const substrExpressionOperator = new SubstrExpressionOperator();
