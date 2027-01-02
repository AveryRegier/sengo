import { SimilarityExpressionOperator } from './similarityOperator';

class SimilarityDotProductExpressionOperator extends SimilarityExpressionOperator {
  constructor() {
    super('$similarityDotProduct');
  }

  protected calculate(pairs: readonly (readonly [number, number])[]): number {
    return pairs.reduce((sum, [a, b]) => sum + a * b, 0);
  }

  protected score(result: number): number {
    return (result + 1) / 2;
  }
}

export const similarityDotProductExpressionOperator =
  new SimilarityDotProductExpressionOperator();
