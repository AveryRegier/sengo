import { SimilarityExpressionOperator } from './similarityOperator';

class SimilarityEuclideanExpressionOperator extends SimilarityExpressionOperator {
  constructor() {
    super('$similarityEuclidean');
  }

  protected calculate(pairs: readonly (readonly [number, number])[]): number {
    return Math.sqrt(pairs.reduce((sum, [a, b]) => sum + (a - b) ** 2, 0));
  }

  protected score(result: number): number {
    return 1 / (1 + result);
  }
}

export const similarityEuclideanExpressionOperator =
  new SimilarityEuclideanExpressionOperator();
