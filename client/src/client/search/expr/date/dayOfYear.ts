import { dayOfYear } from './time';
import { DatePartExpressionOperator } from './part';

export const dayOfYearExpressionOperator = new DatePartExpressionOperator(
  '$dayOfYear',
  dayOfYear,
);
