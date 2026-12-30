import {
  containsValue,
  SetExpressionOperator,
  uniqueValues,
} from './operator';

export const setEqualsExpressionOperator = new SetExpressionOperator({
  name: '$setEquals',
  minimumArity: 2,
  arityCode: 17045,
  operandCode: 5887502,
  evaluate: values => {
    const expected = uniqueValues(values[0]);
    return values.slice(1).every(value => {
      const candidate = uniqueValues(value);
      return expected.length === candidate.length &&
        expected.every(item => containsValue(candidate, item));
    });
  },
});
