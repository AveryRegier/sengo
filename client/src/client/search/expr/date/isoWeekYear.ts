import { isoParts } from './time';
import { DatePartExpressionOperator } from './part';

export const isoWeekYearExpressionOperator = new DatePartExpressionOperator(
  '$isoWeekYear',
  (date, timezone) => isoParts(date, timezone).isoWeekYear,
);
