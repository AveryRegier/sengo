import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';

type SimilarityKind = 'cosine' | 'dotProduct' | 'euclidean';

class SimilarityExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly kind: SimilarityKind,
  ) {}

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
    const pair = left.map((value, index) => {
      const other = right[index];
      if (!isNumericOrBoolean(value) || !isNumericOrBoolean(other)) {
        throw expressionError(10413203, `${this.name} vector elements must be numeric or boolean`);
      }
      return [Number(value), Number(other)] as const;
    });

    let result: number;
    if (this.kind === 'dotProduct') {
      result = pair.reduce((sum, [a, b]) => sum + a * b, 0);
    } else if (this.kind === 'euclidean') {
      result = Math.sqrt(pair.reduce((sum, [a, b]) => sum + (a - b) ** 2, 0));
    } else {
      const dot = pair.reduce((sum, [a, b]) => sum + a * b, 0);
      const leftNorm = Math.sqrt(pair.reduce((sum, [a]) => sum + a * a, 0));
      const rightNorm = Math.sqrt(pair.reduce((sum, [, b]) => sum + b * b, 0));
      result = leftNorm === 0 || rightNorm === 0 ? 0 : dot / (leftNorm * rightNorm);
    }

    if (record?.score !== true) return result;
    if (this.kind === 'euclidean') return 1 / (1 + result);
    return (result + 1) / 2;
  }
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isNumericOrBoolean(value: unknown): value is number | boolean {
  return typeof value === 'number' || typeof value === 'boolean';
}

export const similarityCosineExpressionOperator =
  new SimilarityExpressionOperator('$similarityCosine', 'cosine');
export const similarityDotProductExpressionOperator =
  new SimilarityExpressionOperator('$similarityDotProduct', 'dotProduct');
export const similarityEuclideanExpressionOperator =
  new SimilarityExpressionOperator('$similarityEuclidean', 'euclidean');

export const similarityExpressionOperators: Record<string, ExpressionOperator> = {
  $similarityCosine: similarityCosineExpressionOperator,
  $similarityDotProduct: similarityDotProductExpressionOperator,
  $similarityEuclidean: similarityEuclideanExpressionOperator,
};
