import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { rejectBsonNumericOperands } from './operator';

type RoundingExpressionOptions = {
  name: string;
  round: (scaledValue: number, value: number, place: number) => number;
};

export class RoundingExpressionOperator implements ExpressionOperator {
  readonly name: string;

  constructor(private readonly options: RoundingExpressionOptions) {
    this.name = options.name;
  }

  children(operand: unknown): unknown[] {
    return this.normalize(operand);
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const [rawValue, rawPlace = 0] =
      this.normalize(operand).map(value => context.evaluate(value));
    if (
      rawValue === null ||
      rawValue === undefined ||
      rawPlace === null ||
      rawPlace === undefined
    ) {
      return null;
    }
    rejectBsonNumericOperands(this.name, [rawValue, rawPlace]);
    if (typeof rawPlace !== 'number') {
      throw expressionError(
        16004,
        `Expression ${this.name} decimal place argument must be an integer`,
      );
    }
    if (!Number.isInteger(rawPlace)) {
      throw expressionError(
        51082,
        `Expression ${this.name} decimal place argument must be an integer`,
      );
    }
    if (rawPlace < -20 || rawPlace > 100) {
      throw expressionError(
        51083,
        `Expression ${this.name} decimal place argument is out of range`,
      );
    }
    if (typeof rawValue !== 'number' || typeof rawPlace !== 'number') {
      throw expressionError(
        51081,
        `Expression ${this.name} requires numeric operands`,
      );
    }
    const factor = 10 ** rawPlace;
    return this.options.round(rawValue * factor, rawValue, rawPlace) / factor;
  }

  validate(operand: unknown): void {
    this.normalize(operand);
  }

  private normalize(operand: unknown): unknown[] {
    const values = Array.isArray(operand) ? operand : [operand];
    if (values.length < 1 || values.length > 2) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes 1 or 2 arguments`,
      );
    }
    return values;
  }
}
