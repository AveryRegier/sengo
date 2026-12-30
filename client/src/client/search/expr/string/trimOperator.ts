import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import {
  bsonTypeName,
  isNullish,
  StringExpressionOperator,
} from './operator';

type TrimOperand = {
  input: unknown;
  chars?: unknown;
};

export abstract class TrimExpressionOperator
  extends StringExpressionOperator<TrimOperand> {
  abstract readonly name: '$trim' | '$ltrim' | '$rtrim';

  protected childrenOf(operand: TrimOperand): unknown[] {
    return Object.prototype.hasOwnProperty.call(operand, 'chars')
      ? [operand.input, operand.chars]
      : [operand.input];
  }

  protected evaluateNormalized(
    operand: TrimOperand,
    context: ExpressionContext,
  ): unknown {
    const input = context.evaluator.evaluate(
      context.document,
      operand.input,
      context.variables,
      true,
    );
    if (!isNullish(input) && typeof input !== 'string') {
      throw expressionError(
        50699,
        `${this.name} requires its input to be a string, found: ${bsonTypeName(input)}`,
      );
    }

    const hasChars = Object.prototype.hasOwnProperty.call(operand, 'chars');
    let chars: unknown;
    if (hasChars) {
      chars = context.evaluator.evaluate(
        context.document,
        operand.chars,
        context.variables,
        true,
      );
      if (!isNullish(chars) && typeof chars !== 'string') {
        throw expressionError(
          50700,
          `${this.name} requires 'chars' to be a string, found: ${bsonTypeName(chars)}`,
        );
      }
    }
    if (isNullish(input) || (hasChars && isNullish(chars))) return null;
    return !hasChars
      ? this.trimDefault(input)
      : this.trimCharacters(input, chars as string);
  }

  protected normalize(operand: unknown): TrimOperand {
    if (operand === null || typeof operand !== 'object' || Array.isArray(operand)) {
      throw expressionError(
        50696,
        `${this.name} only supports an object as an argument`,
      );
    }
    const record = operand as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, 'input')) {
      throw expressionError(
        50695,
        `${this.name} requires an 'input' field`,
      );
    }
    const unknown = Object.keys(record).find(
      key => key !== 'input' && key !== 'chars',
    );
    if (unknown !== undefined) {
      throw expressionError(
        50694,
        `${this.name} found an unknown argument: ${unknown}`,
      );
    }
    return record as TrimOperand;
  }

  protected abstract trimDefault(input: string): string;

  protected abstract trimCharacters(input: string, chars: string): string;
}

export function trimCodePoints(
  input: string,
  chars: string,
  direction: 'both' | 'left' | 'right',
): string {
  const trimSet = new Set(Array.from(chars));
  const points = Array.from(input);
  let start = 0;
  let end = points.length;
  if (direction !== 'right') {
    while (start < end && trimSet.has(points[start])) start++;
  }
  if (direction !== 'left') {
    while (end > start && trimSet.has(points[end - 1])) end--;
  }
  return points.slice(start, end).join('');
}
