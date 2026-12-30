import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const dayOfWeekExpressionOperator = new DatePartExpressionOperator(
  '$dayOfWeek',
  (date, timezone) => {
    const parts = dateTimeParts(date, timezone);
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
      .getUTCDay() + 1;
  },
);
