import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { rejectBsonNumericOperands } from './operator';

type UnaryNumericExpressionOptions = {
  name: string;
  invalidCode: number;
  evaluate: (value: number) => number;
};

export class UnaryNumericExpressionOperator implements ExpressionOperator {
  readonly name: string;

  constructor(private readonly options: UnaryNumericExpressionOptions) {
    this.name = options.name;
  }

  children(operand: unknown): unknown[] {
    return [this.normalize(operand)];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const value = context.evaluate(this.normalize(operand));
    if (value === null || value === undefined) return null;
    rejectBsonNumericOperands(this.name, [value]);
    if (typeof value !== 'number') {
      throw expressionError(
        this.options.invalidCode,
        `Expression ${this.name} requires a numeric operand`,
      );
    }
    return this.options.evaluate(value);
  }

  validate(operand: unknown): void {
    this.normalize(operand);
  }

  private normalize(operand: unknown): unknown {
    if (!Array.isArray(operand)) return operand;
    if (operand.length !== 1) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes exactly 1 arguments`,
      );
    }
    return operand[0];
  }
}
