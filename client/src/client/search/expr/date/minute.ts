import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const minuteExpressionOperator = new DatePartExpressionOperator(
  '$minute',
  (date, timezone) => dateTimeParts(date, timezone).minute,
);
