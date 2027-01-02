import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { requireString } from './operator';
import {
  createRegex,
  isRecord,
  regexMatches,
  validateRegexOperand,
} from './regexCompatibility';

class RegexFindAllExpressionOperator implements ExpressionOperator {
  readonly name = '$regexFindAll';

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
    if (input == null) return [];
    requireString(input, this.name, 40090);
    const regex = createRegex(
      context.evaluate(args.regex),
      args.options === undefined ? '' : context.evaluate(args.options),
      this.name,
    );
    return regexMatches(input, regex);
  }
}

export const regexFindAllExpressionOperator = new RegexFindAllExpressionOperator();
