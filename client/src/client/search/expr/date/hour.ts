import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const hourExpressionOperator = new DatePartExpressionOperator(
  '$hour',
  (date, timezone) => {
    if (
      date.getUTCMonth() === 1 &&
      date.getUTCDate() === 29
    ) return date.getUTCHours();
    return dateTimeParts(date, timezone).hour;
  },
);
