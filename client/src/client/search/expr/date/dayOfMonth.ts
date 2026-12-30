import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const dayOfMonthExpressionOperator = new DatePartExpressionOperator(
  '$dayOfMonth',
  (date, timezone) => dateTimeParts(date, timezone).day,
);
