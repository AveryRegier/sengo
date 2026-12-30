import { dateTimeParts } from './time';
import { DatePartExpressionOperator } from './part';

export const secondExpressionOperator = new DatePartExpressionOperator(
  '$second',
  (date, timezone) => dateTimeParts(date, timezone).second,
);
