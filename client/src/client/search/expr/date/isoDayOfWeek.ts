import { isoParts } from './time';
import { DatePartExpressionOperator } from './part';

export const isoDayOfWeekExpressionOperator = new DatePartExpressionOperator(
  '$isoDayOfWeek',
  (date, timezone) => isoParts(date, timezone).isoDayOfWeek,
);
