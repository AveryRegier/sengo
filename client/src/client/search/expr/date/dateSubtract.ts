import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import { addCalendar, dateFromUnknown, timezoneString } from './time';

type DateSubtractOperand = {
  startDate: unknown;
  unit: unknown;
  amount: unknown;
  timezone?: unknown;
};

class DateSubtractExpressionOperator
  extends DateExpressionOperator<DateSubtractOperand> {
  readonly name = '$dateSubtract';

  protected childrenOf(operand: DateSubtractOperand): unknown[] {
    return [operand.startDate, operand.unit, operand.amount, operand.timezone];
  }

  protected evaluateNormalized(
    operand: DateSubtractOperand,
    context: ExpressionContext,
  ): unknown {
    const value = context.evaluate(operand.startDate);
    if (value === null || value === undefined) return null;
    const date = dateFromUnknown(value);
    const unit = context.evaluate(operand.unit);
    const amount = context.evaluate(operand.amount);
    if (!date || typeof unit !== 'string' || !Number.isFinite(amount)) {
      return this.invalid(9, '$dateSubtract requires valid date inputs');
    }
    try {
      return addCalendar(
        date,
        unit,
        -(amount as number),
        timezoneString(context.evaluate(operand.timezone)),
      );
    } catch {
      return this.invalid(9, `$dateSubtract invalid unit: ${String(unit)}`);
    }
  }

  protected normalize(operand: unknown): DateSubtractOperand {
    const value = this.recordOperand(operand);
    if (!('startDate' in value) || !('unit' in value) || !('amount' in value)) {
      return this.invalid(
        9,
        '$dateSubtract requires startDate, unit, and amount',
      );
    }
    return value as DateSubtractOperand;
  }
}

export const dateSubtractExpressionOperator =
  new DateSubtractExpressionOperator();
