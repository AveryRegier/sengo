import type { ExpressionContext } from '../expressionOperator';
import { parseDate } from './format';
import { DateExpressionOperator } from './operator';
import { dateFromUnknown, timezoneString } from './time';

type DateFromStringOperand = {
  dateString: unknown;
  format?: unknown;
  timezone?: unknown;
  onNull?: unknown;
  onError?: unknown;
};

class DateFromStringExpressionOperator
  extends DateExpressionOperator<DateFromStringOperand> {
  readonly name = '$dateFromString';

  protected childrenOf(operand: DateFromStringOperand): unknown[] {
    return [
      operand.dateString,
      operand.format,
      operand.timezone,
      operand.onNull,
      operand.onError,
    ];
  }

  protected evaluateNormalized(
    operand: DateFromStringOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.dateString);
    if (value === null || value === undefined) {
      return 'onNull' in operand ? context.evaluate(operand.onNull) : null;
    }
    try {
      const format = operand.format === undefined
        ? undefined
        : context.evaluate(operand.format);
      if (format !== undefined && typeof format !== 'string') {
        throw new Error('format must be a string');
      }
      if (typeof value !== 'string') throw new Error('dateString must be a string');
      const timezone = timezoneString(context.evaluate(operand.timezone));
      const result = format === undefined
        ? dateFromUnknown(value)
        : parseDate(value, format, timezone);
      if (!result) throw new Error('failed to parse date');
      return result;
    } catch {
      if ('onError' in operand) return context.evaluate(operand.onError);
      return this.invalid(241, '$dateFromString failed to parse date');
    }
  }

  protected normalize(operand: unknown): DateFromStringOperand {
    const value = this.recordOperand(operand);
    if (!('dateString' in value)) {
      return this.invalid(9, "$dateFromString requires 'dateString'");
    }
    return value as DateFromStringOperand;
  }
}

export const dateFromStringExpressionOperator =
  new DateFromStringExpressionOperator();
