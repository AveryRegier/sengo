import { SimilarityExpressionOperator } from './similarityOperator';

class SimilarityCosineExpressionOperator extends SimilarityExpressionOperator {
  constructor() {
    super('$similarityCosine');
  }

  protected calculate(pairs: readonly (readonly [number, number])[]): number {
    const dot = pairs.reduce((sum, [a, b]) => sum + a * b, 0);
    const leftNorm = Math.sqrt(pairs.reduce((sum, [a]) => sum + a * a, 0));
    const rightNorm = Math.sqrt(pairs.reduce((sum, [, b]) => sum + b * b, 0));
    return leftNorm === 0 || rightNorm === 0 ? 0 : dot / (leftNorm * rightNorm);
  }

  protected score(result: number): number {
    return (result + 1) / 2;
  }
}

export const similarityCosineExpressionOperator = new SimilarityCosineExpressionOperator();
