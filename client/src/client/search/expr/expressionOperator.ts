import { MongoServerError } from '../../../errors';

export type ExpressionContext = {
  variables: Readonly<Record<string, unknown>>;
  nested: boolean;
  evaluate(
    expression: unknown,
    variables?: Readonly<Record<string, unknown>>,
  ): unknown;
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
