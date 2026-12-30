import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import { dateFromUnknown, differenceInUnit, timezoneString } from './time';

type DateDiffOperand = {
  startDate: unknown;
  endDate: unknown;
  unit: unknown;
  timezone?: unknown;
};

class DateDiffExpressionOperator
  extends DateExpressionOperator<DateDiffOperand> {
  readonly name = '$dateDiff';

  protected childrenOf(operand: DateDiffOperand): unknown[] {
    return [operand.startDate, operand.endDate, operand.unit, operand.timezone];
  }

  protected evaluateNormalized(
    operand: DateDiffOperand,
    context: ExpressionContext,
  ): unknown {
    const startValue = context.evaluate(operand.startDate);
    const endValue = context.evaluate(operand.endDate);
    if (startValue === null || startValue === undefined ||
        endValue === null || endValue === undefined) return null;
    const start = dateFromUnknown(startValue);
    const end = dateFromUnknown(endValue);
    const unit = context.evaluate(operand.unit);
    if (!start || !end || typeof unit !== 'string') {
      return this.invalid(9, '$dateDiff requires valid date inputs');
    }
    try {
      return differenceInUnit(
        start,
        end,
        unit,
        timezoneString(context.evaluate(operand.timezone)),
      );
    } catch {
      return this.invalid(9, `$dateDiff invalid unit: ${unit}`);
    }
  }

  protected normalize(operand: unknown): DateDiffOperand {
    const value = this.recordOperand(operand);
    if (!('startDate' in value) || !('endDate' in value) || !('unit' in value)) {
      return this.invalid(
        9,
        '$dateDiff requires startDate, endDate, and unit',
      );
    }
    return value as DateDiffOperand;
  }
}

export const dateDiffExpressionOperator = new DateDiffExpressionOperator();
