import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { compareUnknown, isRecord } from './operator';

type NOperand = { input: unknown; n: unknown };

class ExtremesNExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly direction: 1 | -1,
  ) {}

  children(operand: unknown): unknown[] {
    return isRecord(operand) ? [operand.input, operand.n] : [];
  }

  validate(operand: unknown): void {
    if (!isRecord(operand) || !hasOwn(operand, 'input') || !hasOwn(operand, 'n')) {
      throw expressionError(5788200, `${this.name} requires input and n`);
    }
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const args = operand as NOperand;
    const [input, n] = [args.input, args.n].map(value => context.evaluate(value));
    if (!Array.isArray(input)) {
      throw expressionError(5788200, 'Input must be an array');
    }
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw expressionError(5788201, "'n' must be a non-negative integer");
    }
    return input
      .filter(value => value != null)
      .sort((left, right) => compareUnknown(left, right) * this.direction)
      .slice(0, n);
  }
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function createExtremesNExpressionOperator(
  name: string,
  direction: 1 | -1,
): ExpressionOperator {
  return new ExtremesNExpressionOperator(name, direction);
}
