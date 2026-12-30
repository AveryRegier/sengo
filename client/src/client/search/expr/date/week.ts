import { calendarWeek } from './time';
import { DatePartExpressionOperator } from './part';

export const weekExpressionOperator = new DatePartExpressionOperator(
  '$week',
  calendarWeek,
);
