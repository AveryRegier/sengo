import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const millisecondExpressionOperator = new DatePartExpressionOperator(
  '$millisecond',
  (date, timezone) => dateTimeParts(date, timezone).millisecond,
);
