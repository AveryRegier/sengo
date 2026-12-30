import { MongoServerError } from '../../../errors';
import type { QueryExpressionEvaluator } from './queryExpression';

export type ExpressionContext = {
  document: Record<string, unknown>;
  evaluator: QueryExpressionEvaluator;
  variables: Readonly<Record<string, unknown>>;
  nested: boolean;
};

export interface ExpressionOperator {
  readonly name: string;
  children(operand: unknown): unknown[];
  evaluate(operand: unknown, context: ExpressionContext): unknown;
  validate(operand: unknown): void;
}

export function expressionError(
  code: number,
  message: string,
): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}
