import type { ExpressionContext } from '../expressionOperator';
import { formatDate } from './format';
import { DateExpressionOperator } from './operator';
import { timezoneString } from './time';

type DateToStringOperand = {
  date: unknown;
  format?: unknown;
  timezone?: unknown;
  onNull?: unknown;
};

class DateToStringExpressionOperator
  extends DateExpressionOperator<DateToStringOperand> {
  readonly name = '$dateToString';

  protected childrenOf(operand: DateToStringOperand): unknown[] {
    return [operand.date, operand.format, operand.timezone, operand.onNull];
  }

  protected evaluateNormalized(
    operand: DateToStringOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.date);
    if (value === null || value === undefined) {
      return 'onNull' in operand ? context.evaluate(operand.onNull) : null;
    }
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      return this.invalid(16006, '$dateToString requires a date input');
    }
    const format = operand.format === undefined
      ? '%Y-%m-%dT%H:%M:%S.%LZ'
      : context.evaluate(operand.format);
    if (typeof format !== 'string') {
      return this.invalid(16006, '$dateToString format must be a string');
    }
    return formatDate(
      value,
      format,
      timezoneString(context.evaluate(operand.timezone)),
    );
  }

  protected normalize(operand: unknown): DateToStringOperand {
    const value = this.recordOperand(operand, 16006);
    if (!('date' in value)) {
      return this.invalid(16006, "$dateToString requires 'date'");
    }
    return value as DateToStringOperand;
  }
}

export const dateToStringExpressionOperator =
  new DateToStringExpressionOperator();
