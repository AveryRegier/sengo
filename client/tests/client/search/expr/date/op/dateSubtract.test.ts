import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateSubtract query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('subtracts calendar units and supports negative amounts', async () => {
    const positive = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateSubtract: {
              startDate: '$occurredAt',
              unit: 'day',
              amount: 2,
            },
          },
          new Date('2024-02-27T23:45:12.345Z'),
        ],
      },
    } as any).toArray();
    const negative = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateSubtract: {
              startDate: '$occurredAt',
              unit: 'day',
              amount: -1,
            },
          },
          new Date('2024-03-01T23:45:12.345Z'),
        ],
      },
    } as any).toArray();

    expect(positive.map(release => release._id)).toEqual(['release-leap']);
    expect(negative.map(release => release._id)).toEqual(['release-leap']);
  });

  it('uses timezone-aware calendar math across DST', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateSubtract: {
              startDate: '$nextAt',
              unit: 'day',
              amount: 1,
              timezone: 'America/New_York',
            },
          },
          new Date('2021-03-13T15:00:00.000Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-dst']);
  });

  it('returns null for missing dates', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateSubtract: {
              startDate: '$missingDate',
              unit: 'minute',
              amount: 1,
            },
          },
          null,
        ],
      },
    } as any).toArray();

    expect(found).toHaveLength(4);
  });
});
