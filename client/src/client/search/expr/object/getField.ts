import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';
import { hasOwn } from '../compatibilityOperator';

export const getFieldExpressionOperator: ExpressionOperator = {
  name: '$getField',
  children(operand: unknown): unknown[] {
    if (typeof operand === 'string') return [];
    return isRecord(operand)
      ? [operand.field, ...(hasOwn(operand, 'input') ? [operand.input] : [])]
      : [];
  },
  validate(operand: unknown): void {
    if (typeof operand === 'string') return;
    if (!isRecord(operand)) {
      throw expressionError(3041701, '$getField requires a string or object argument');
    }
    if (!hasOwn(operand, 'field')) {
      throw expressionError(3041702, "$getField requires 'field'");
    }
  },
  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const record = typeof operand === 'string' ? { field: operand } : operand as Record<string, unknown>;
    const field = context.evaluate(record.field);
    const input = hasOwn(record, 'input')
      ? context.evaluate(record.input)
      : context.variables.CURRENT;
    if (input == null) return null;
    if (typeof field !== 'string') {
      throw expressionError(3041704, '$getField field must evaluate to a string');
    }
    if (!isRecord(input)) {
      throw expressionError(3041703, '$getField input must evaluate to an object');
    }
    return hasOwn(input, field) ? input[field] : undefined;
  },
};
