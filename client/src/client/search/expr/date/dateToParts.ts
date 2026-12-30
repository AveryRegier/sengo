import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import { dateTimeParts, isoParts, timezoneString } from './time';

type DateToPartsOperand = {
  date: unknown;
  timezone?: unknown;
  iso8601?: unknown;
};

class DateToPartsExpressionOperator
  extends DateExpressionOperator<DateToPartsOperand> {
  readonly name = '$dateToParts';

  protected childrenOf(operand: DateToPartsOperand): unknown[] {
    return [operand.date, operand.timezone, operand.iso8601];
  }

  protected evaluateNormalized(
    operand: DateToPartsOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.date);
    if (value === null || value === undefined) return null;
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      return this.invalid(16006, '$dateToParts requires a date input');
    }
    const timezone = timezoneString(context.evaluate(operand.timezone));
    const parts = dateTimeParts(value, timezone);
    if (context.evaluate(operand.iso8601) === true) {
      return {
        ...isoParts(value, timezone),
        hour: parts.hour,
        minute: parts.minute,
        second: parts.second,
        millisecond: parts.millisecond,
      };
    }
    return parts;
  }

  protected normalize(operand: unknown): DateToPartsOperand {
    const value = this.recordOperand(operand, 16006);
    if (!('date' in value)) {
      return this.invalid(16006, "$dateToParts requires 'date'");
    }
    return value as DateToPartsOperand;
  }
}

export const dateToPartsExpressionOperator =
  new DateToPartsExpressionOperator();
