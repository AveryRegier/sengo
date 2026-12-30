import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import { timezoneString } from './time';

export type DatePartOperand = {
  date: unknown;
  timezone?: unknown;
};

export class DatePartExpressionOperator
  extends DateExpressionOperator<DatePartOperand> {
  constructor(
    readonly name: string,
    private readonly extract: (date: Date, timezone: string) => number,
  ) {
    super();
  }

  protected childrenOf(operand: DatePartOperand): unknown[] {
    return [operand.date, operand.timezone];
  }

  protected evaluateNormalized(
    operand: DatePartOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.date);
    if (value === null || value === undefined) return null;
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      return this.invalid(16006, `${this.name} requires a date input`);
    }
    return this.extract(
      value,
      timezoneString(context.evaluate(operand.timezone)),
    );
  }

  protected normalize(operand: unknown): DatePartOperand {
    if (operand !== null && typeof operand === 'object' &&
        !Array.isArray(operand)) {
      const value = operand as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(value, 'date')) {
        return value as DatePartOperand;
      }
    }
    return { date: operand };
  }
}
