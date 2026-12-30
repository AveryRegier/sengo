import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import { dateFromUnknown, timezoneString, truncateCalendar } from './time';

type DateTruncOperand = {
  date: unknown;
  unit: unknown;
  binSize?: unknown;
  timezone?: unknown;
  startOfWeek?: unknown;
};

class DateTruncExpressionOperator
  extends DateExpressionOperator<DateTruncOperand> {
  readonly name = '$dateTrunc';

  protected childrenOf(operand: DateTruncOperand): unknown[] {
    return [
      operand.date,
      operand.unit,
      operand.binSize,
      operand.timezone,
      operand.startOfWeek,
    ];
  }

  protected evaluateNormalized(
    operand: DateTruncOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.date);
    if (value === null || value === undefined) return null;
    const date = dateFromUnknown(value);
    const unit = context.evaluate(operand.unit);
    const binSize = operand.binSize === undefined
      ? 1
      : context.evaluate(operand.binSize);
    const startOfWeek = operand.startOfWeek === undefined
      ? 'sunday'
      : context.evaluate(operand.startOfWeek);
    if (!date || typeof unit !== 'string' ||
        typeof binSize !== 'number' || !Number.isFinite(binSize) ||
        typeof startOfWeek !== 'string') {
      return this.invalid(9, '$dateTrunc requires valid options');
    }
    if (binSize <= 0 || !Number.isInteger(binSize)) {
      return this.invalid(5439018, "'binSize' must be a positive integer");
    }
    try {
      return truncateCalendar(
        date,
        unit,
        binSize,
        timezoneString(context.evaluate(operand.timezone)),
        startOfWeek,
      );
    } catch {
      return this.invalid(9, '$dateTrunc contains an invalid option');
    }
  }

  protected normalize(operand: unknown): DateTruncOperand {
    const value = this.recordOperand(operand);
    if (!('date' in value) || !('unit' in value)) {
      return this.invalid(9, '$dateTrunc requires date and unit');
    }
    return value as DateTruncOperand;
  }
}

export const dateTruncExpressionOperator = new DateTruncExpressionOperator();
