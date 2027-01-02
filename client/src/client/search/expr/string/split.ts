import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { requireString } from './operator';
import { uniqueFlags } from './regexCompatibility';

class SplitExpressionOperator implements ExpressionOperator {
  readonly name = '$split';

  children(operand: unknown): unknown[] {
    return Array.isArray(operand) ? operand : [];
  }

  validate(operand: unknown): void {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(16020, 'Expression $split takes exactly 2 arguments');
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const [input, separator] = (operand as unknown[]).map(value => context.evaluate(value));
    requireString(input, this.name, 40085);
    if (typeof separator === 'string') {
      if (separator.length === 0) {
        throw expressionError(40086, 'split delimiter must not be empty');
      }
      return input.split(separator);
    }
    if (!(separator instanceof RegExp)) {
      throw expressionError(40087, 'split delimiter must be a string or regex');
    }
    const regex = new RegExp(
      separator.source,
      uniqueFlags(separator.flags.replace(/[gy]/g, '') + 'g'),
    );
    return input.split(regex);
  }
}

export const splitExpressionOperator = new SplitExpressionOperator();
