import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import {
  addCalendar,
  dateFromUnknown,
  isRecordOperand,
  timezoneString,
} from './time';

type DateAddOperand = {
  startDate: unknown;
  unit: unknown;
  amount: unknown;
  timezone?: unknown;
};

class DateAddExpressionOperator
  extends DateExpressionOperator<DateAddOperand> {
  readonly name = '$dateAdd';

  protected childrenOf(operand: DateAddOperand): unknown[] {
    return [
      operand.startDate,
      operand.unit,
      operand.amount,
      operand.timezone,
    ];
  }

  protected evaluateNormalized(
    operand: DateAddOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.startDate);
    if (value === null || value === undefined) return null;
    const date = dateFromUnknown(value);
    if (!date) {
      return this.invalid(9, '$dateAdd requires a valid date for startDate');
    }
    const unit = context.evaluate(operand.unit);
    const amount = context.evaluate(operand.amount);
    if (typeof unit !== 'string' || !Number.isFinite(amount)) {
      return this.invalid(9, '$dateAdd requires a unit and numeric amount');
    }
    try {
      return addCalendar(
        date,
        unit,
        amount as number,
        timezoneString(context.evaluate(operand.timezone)),
      );
    } catch {
      return this.invalid(9, `$dateAdd invalid unit or timezone: ${String(unit)}`);
    }
  }

  protected normalize(operand: unknown): DateAddOperand {
    const value = this.recordOperand(operand);
    if (!isRecordOperand(value) ||
        !('startDate' in value) || !('unit' in value) || !('amount' in value)) {
      return this.invalid(
        9,
        '$dateAdd requires startDate, unit, and amount',
      );
    }
    return value as DateAddOperand;
  }
}

export const dateAddExpressionOperator = new DateAddExpressionOperator();
