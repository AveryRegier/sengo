import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { requireString } from './operator';
import { createRegex, isRecord, validateRegexOperand } from './regexCompatibility';

class RegexMatchExpressionOperator implements ExpressionOperator {
  readonly name = '$regexMatch';

  children(operand: unknown): unknown[] {
    return isRecord(operand) ? Object.values(operand) : [];
  }

  validate(operand: unknown): void {
    validateRegexOperand(operand, this.name, ['input', 'regex']);
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as Record<string, unknown>;
    const input = context.evaluate(args.input);
    if (input == null) return null;
    requireString(input, this.name, 40090);
    const regex = createRegex(
      context.evaluate(args.regex),
      args.options === undefined ? '' : context.evaluate(args.options),
      this.name,
    );
    return regex.test(input);
  }
}

export const regexMatchExpressionOperator = new RegexMatchExpressionOperator();
