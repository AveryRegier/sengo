import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const monthExpressionOperator = new DatePartExpressionOperator(
  '$month',
  (date, timezone) => dateTimeParts(date, timezone).month,
);
