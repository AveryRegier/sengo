import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from './operator';

class MedianExpressionOperator implements ExpressionOperator {
  readonly name = '$median';

  children(operand: unknown): unknown[] {
    return isRecord(operand) ? [operand.input, operand.method] : [];
  }

  validate(operand: unknown): void {
    if (!isRecord(operand)) {
      throw expressionError(40414, '$median requires an object argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'method')) {
      throw expressionError(40414, "$median missing required field 'method'");
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as Record<string, unknown>;
    const values = numericValues(context.evaluate(args.input));
    if (values.length === 0) return null;
    values.sort((left, right) => left - right);
    return values[Math.floor((values.length - 1) / 2)];
  }
}

function numericValues(value: unknown): number[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item): item is number => typeof item === 'number');
}

export const medianExpressionOperator = new MedianExpressionOperator();
