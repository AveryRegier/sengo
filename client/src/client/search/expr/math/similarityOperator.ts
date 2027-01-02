import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';

type VectorPair = readonly [number, number];

export abstract class SimilarityExpressionOperator implements ExpressionOperator {
  constructor(readonly name: string) {}

  children(operand: unknown): unknown[] {
    if (Array.isArray(operand)) return operand;
    return isRecord(operand)
      ? [operand.vectors, ...(hasOwn(operand, 'score') ? [operand.score] : [])]
      : [];
  }

  validate(operand: unknown): void {
    const rawVectors = Array.isArray(operand)
      ? operand
      : isRecord(operand) && Array.isArray(operand.vectors)
        ? operand.vectors
        : undefined;
    if (!rawVectors || rawVectors.length !== 2) {
      throw expressionError(10413209, `${this.name} requires exactly two vectors`);
    }
    if (isRecord(operand) && hasOwn(operand, 'score') &&
      typeof operand.score !== 'boolean') {
      throw expressionError(10413206, `${this.name} score must be a boolean`);
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const record = isRecord(operand) ? operand : undefined;
    const rawVectors = Array.isArray(operand)
      ? operand
      : record!.vectors as unknown[];
    const [left, right] = rawVectors.map(value => context.evaluate(value));
    if (left == null || right == null) return null;
    if (!Array.isArray(left) || !Array.isArray(right)) {
      throw expressionError(10413200, `${this.name} vectors must be arrays or binData vectors`);
    }
    if (left.length !== right.length) {
      throw expressionError(10413202, `${this.name} vectors must be the same size`);
    }
    const pairs = left.map((value, index): VectorPair => {
      const other = right[index];
      if (!isNumericOrBoolean(value) || !isNumericOrBoolean(other)) {
        throw expressionError(10413203, `${this.name} vector elements must be numeric or boolean`);
      }
      return [Number(value), Number(other)];
    });

    const result = this.calculate(pairs);
    return record?.score === true ? this.score(result) : result;
  }

  protected abstract calculate(pairs: VectorPair[]): number;
  protected abstract score(result: number): number;
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isNumericOrBoolean(value: unknown): value is number | boolean {
  return typeof value === 'number' || typeof value === 'boolean';
}
