import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$add query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('adds field and literal numeric operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $add: ['$score', '$bonus', 2] }, 22] },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-b']);
  });

  it('supports zero, one, and array-wrapped operands', async () => {
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $add: [] }, 0] },
    }, { sort: { _id: 1 } }).toArray();
    const single = await fixture.collection.find({
      $expr: { $eq: [{ $add: '$score' }, 12] },
    }).toArray();

    expect(empty.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
    expect(single.map(batch => batch._id)).toEqual(['batch-a']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $add: ['$score', '$optional'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it('adds milliseconds to dates', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $add: ['$scheduledAt', 1500] },
          new Date('2026-01-02T00:00:01.500Z'),
        ],
      },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-b']);
  });

  it.each([
    ['scalar', '$scheduledAt'],
    ['array', ['$scheduledAt']],
  ])('preserves a single date operand in %s form', async (_label, operand) => {
    const projected = await fixture.collection.find(
      { _id: 'batch-a' },
      { projection: { _id: 0, result: { $add: operand } } },
    ).toArray();

    expect(projected).toEqual([{ result: new Date('2026-01-01T00:00:00.000Z') }]);
  });

  it('adds multiple numeric milliseconds to a date', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $add: ['$scheduledAt', 1000, 2000, -500] },
          new Date('2026-01-01T00:00:02.500Z'),
        ],
      },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-a']);
  });

  it('rejects non-numeric operands', async () => {
    const operation = fixture.collection.find({
      $expr: { $add: ['$score', 'invalid'] },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 14 });
  });
});
