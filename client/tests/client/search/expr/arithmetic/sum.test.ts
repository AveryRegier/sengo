import { describe, it, expect } from 'vitest';
import { evaluateSum } from '../../../../../src/client/search/expr/arithmetic/sum';

// $sum (expression) semantics per MongoDB docs:
// { $sum: <expression> } where the expression evaluates to an array
// returns the sum of the array's numeric values.
// { $sum: [ <expr1>, <expr2>, ... ] } returns the sum of those values.
// Non-numeric values are ignored; all-non-numeric or missing fields yield 0.

describe('$sum expression for arrays', () => {
  it('sums the numeric values of an array field', () => {
    const recipe = { name: 'Pasta', scores: [4, 5, 3] };

    expect(evaluateSum(recipe, '$scores')).toBe(12);
  });

  it('ignores non-numeric values inside the array', () => {
    const recipe = { name: 'Pasta', scores: [4, 'delicious', 5, null, undefined] };

    expect(evaluateSum(recipe, '$scores')).toBe(9);
  });

  it('returns 0 when the array contains no numeric values', () => {
    const recipe = { name: 'Soup', notes: ['fresh', 'zesty'] };

    expect(evaluateSum(recipe, '$notes')).toBe(0);
  });

  it('returns 0 when the field does not exist', () => {
    const recipe = { name: 'Soup' };

    expect(evaluateSum(recipe, '$scores')).toBe(0);
  });

  it('returns 0 for an empty array', () => {
    const recipe = { name: 'Soup', scores: [] };

    expect(evaluateSum(recipe, '$scores')).toBe(0);
  });

  it('sums negative and decimal values', () => {
    const reading = { station: 'Dock 3', temperatures: [-12.5, 7.5, 5] };

    expect(evaluateSum(reading, '$temperatures')).toBe(0);
  });

  it('resolves a nested field path to an array', () => {
    const recipe = { name: 'Ravioli', nutrition: { scores: [1, 2, 3] } };

    expect(evaluateSum(recipe, '$nutrition.scores')).toBe(6);
  });

  it('sums an expression list of field values', () => {
    const recipe = { name: 'Risotto', calories: 320, protein: 14 };

    expect(evaluateSum(recipe, ['$calories', '$protein'])).toBe(334);
  });

  it('ignores non-numeric and missing operands in an expression list', () => {
    const recipe = { name: 'Risotto', calories: 320, chef: 'Marina' };

    expect(evaluateSum(recipe, ['$calories', '$chef', '$protein'])).toBe(320);
  });
});
