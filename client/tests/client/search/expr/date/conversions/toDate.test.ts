import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$toDate query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it.each([
    ['date', '$occurredAt'],
    ['milliseconds', '$epochMs'],
  ] as const)('converts %s values to dates', async (_label, value) => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $toDate: value },
          new Date('2024-02-29T23:45:12.345Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
  });

  it('converts formatted string results to dates', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $toDate: {
              $dateToString: {
                date: '$occurredAt',
                format: '%Y-%m-%dT%H:%M:%S.%LZ',
                timezone: 'UTC',
              },
            },
          },
          new Date('2024-02-29T23:45:12.345Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
  });

  it('returns null for null and missing values', async () => {
    const nullValue = await fixture.collection.find({
      $expr: { $eq: [{ $toDate: '$occurredAt' }, null] },
    } as any).toArray();
    const missingValue = await fixture.collection.find({
      $expr: { $eq: [{ $toDate: '$missingDate' }, null] },
    } as any).toArray();

    expect(nullValue.map(release => release._id)).toEqual(['release-null']);
    expect(missingValue).toHaveLength(4);
  });

  it('rejects an invalid string', async () => {
    const operation = fixture.collection.find({
      $expr: { $toDate: 'broken' },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241 });
  });
});
