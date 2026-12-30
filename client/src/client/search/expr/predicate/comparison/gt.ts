import {
  ComparisonOperator,
  type ComparableValue,
} from './operator';

export class GtOperator extends ComparisonOperator<ComparableValue> {
  readonly name = '$gt';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue > queryValue;
  }
}
