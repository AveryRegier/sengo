import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const yearExpressionOperator = new DatePartExpressionOperator(
  '$year',
  (date, timezone) => dateTimeParts(date, timezone).year,
);
