import type { ExpressionContext } from '../expressionOperator';
import { DateExpressionOperator } from './operator';
import {
  calendarDateFromParts,
  isoDateFromParts,
  timezoneString,
  type DateTimeParts,
} from './time';

const componentNames = [
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
  'millisecond',
  'isoWeekYear',
  'isoWeek',
  'isoDayOfWeek',
] as const;

type DateFromPartsOperand = {
  [name in typeof componentNames[number]]?: unknown;
} & { timezone?: unknown };

class DateFromPartsExpressionOperator
  extends DateExpressionOperator<DateFromPartsOperand> {
  readonly name = '$dateFromParts';

  protected childrenOf(operand: DateFromPartsOperand): unknown[] {
    return [...componentNames, 'timezone'].map(name =>
      operand[name as keyof DateFromPartsOperand],
    );
  }

  protected evaluateNormalized(
    operand: DateFromPartsOperand,
    context: ExpressionContext,
  ): unknown {
    const calendar = ['year', 'month', 'day'].some(name =>
      Object.prototype.hasOwnProperty.call(operand, name),
    );
    const iso = ['isoWeekYear', 'isoWeek', 'isoDayOfWeek'].some(name =>
      Object.prototype.hasOwnProperty.call(operand, name),
    );
    if (calendar && iso) {
      return this.invalid(40489, '$dateFromParts cannot mix date field types');
    }

    const values = Object.fromEntries(
      componentNames
        .filter(name => Object.prototype.hasOwnProperty.call(operand, name))
        .map(name => [name, context.evaluate(operand[name])]),
    );
    if (Object.values(values).some(value =>
      value === null || value === undefined,
    )) return null;
    if (Object.values(values).some(value =>
      typeof value !== 'number' || !Number.isFinite(value),
    )) {
      return this.invalid(9, '$dateFromParts components must be numbers');
    }

    const timezone = timezoneString(context.evaluate(operand.timezone));
    if (iso) {
      return isoDateFromParts(
        values.isoWeekYear as number,
        (values.isoWeek as number | undefined) ?? 1,
        (values.isoDayOfWeek as number | undefined) ?? 1,
        values as Partial<DateTimeParts>,
        timezone,
      );
    }
    return calendarDateFromParts(
      values as Partial<DateTimeParts>,
      timezone,
    );
  }

  protected normalize(operand: unknown): DateFromPartsOperand {
    return this.recordOperand(operand) as DateFromPartsOperand;
  }
}

export const dateFromPartsExpressionOperator =
  new DateFromPartsExpressionOperator();
