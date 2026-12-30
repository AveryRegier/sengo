import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateTrunc query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('truncates to a configured week boundary', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateTrunc: {
              date: '$occurredAt',
              unit: 'week',
              binSize: 1,
              timezone: 'UTC',
              startOfWeek: 'monday',
            },
          },
          new Date('2024-02-26T00:00:00.000Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
  });

  it('returns null for a missing date', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $dateTrunc: { date: '$missingDate', unit: 'hour' } },
          null,
        ],
      },
    } as any).toArray();

    expect(found).toHaveLength(4);
  });

  it('rejects a zero bin size', async () => {
    const operation = fixture.collection.find({
      $expr: {
        $dateTrunc: {
          date: '$occurredAt',
          unit: 'day',
          binSize: 0,
        },
      },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 5439018 });
  });
});
