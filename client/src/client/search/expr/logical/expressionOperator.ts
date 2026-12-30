import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';

type LogicalExpressionOptions = {
  name: string;
  arity?: number;
};

export abstract class LogicalExpressionOperator
  implements ExpressionOperator {
  readonly name: string;

  constructor(private readonly options: LogicalExpressionOptions) {
    this.name = options.name;
  }

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return Array.isArray(operand) ? operand : [operand];
  }

  abstract evaluate(operand: unknown, context: ExpressionContext): unknown;

  validate(operand: unknown): void {
    const operands = Array.isArray(operand) ? operand : [operand];
    if (
      this.options.arity !== undefined &&
      operands.length !== this.options.arity
    ) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes exactly ${this.options.arity} arguments`,
      );
    }
  }
}
