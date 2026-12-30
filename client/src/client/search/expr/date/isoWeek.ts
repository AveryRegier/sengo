import { isoParts } from './time';
import { DatePartExpressionOperator } from './part';

export const isoWeekExpressionOperator = new DatePartExpressionOperator(
  '$isoWeek',
  (date, timezone) => isoParts(date, timezone).isoWeek,
);
