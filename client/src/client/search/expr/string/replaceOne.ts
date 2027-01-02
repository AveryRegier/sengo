import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { requireString } from './operator';
import { isRecord, validateRegexOperand } from './regexCompatibility';

class ReplaceOneExpressionOperator implements ExpressionOperator {
  readonly name = '$replaceOne';

  children(operand: unknown): unknown[] {
    return isRecord(operand) ? Object.values(operand) : [];
  }

  validate(operand: unknown): void {
    validateRegexOperand(operand, this.name, ['input', 'find', 'replacement']);
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as Record<string, unknown>;
    const input = context.evaluate(args.input);
    if (input == null) return null;
    requireString(input, this.name, 40090);
    const find = context.evaluate(args.find);
    const replacement = context.evaluate(args.replacement);
    requireString(replacement, this.name, 51746);
    if (typeof find === 'string') {
      const index = input.indexOf(find);
      return index < 0
        ? input
        : `${input.slice(0, index)}${replacement}${input.slice(index + find.length)}`;
    }
    if (!(find instanceof RegExp)) {
      throw expressionError(51745, 'find must be a string or regex');
    }
    const single = new RegExp(find.source, find.flags.replace(/[gy]/g, ''));
    return input.replace(single, replacement);
  }
}

export const replaceOneExpressionOperator = new ReplaceOneExpressionOperator();
