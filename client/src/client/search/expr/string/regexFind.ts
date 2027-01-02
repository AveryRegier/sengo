import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { requireString } from './operator';
import {
  createRegex,
  isRecord,
  regexMatches,
  validateRegexOperand,
} from './regexCompatibility';

class RegexFindExpressionOperator implements ExpressionOperator {
  readonly name = '$regexFind';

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
    return regexMatches(input, regex)[0] ?? null;
  }
}

export const regexFindExpressionOperator = new RegexFindExpressionOperator();
