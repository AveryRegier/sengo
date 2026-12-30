import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateDiff query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('counts positive and negative date boundaries', async () => {
    const positive = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateDiff: {
              startDate: '$occurredAt',
              endDate: '$nextAt',
              unit: 'day',
            },
          },
          2,
        ],
      },
    } as any).toArray();
    const negative = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateDiff: {
              startDate: '$nextAt',
              endDate: '$occurredAt',
              unit: 'day',
            },
          },
          -2,
        ],
      },
    } as any).toArray();

    expect(positive.map(release => release._id)).toEqual(['release-leap']);
    expect(negative.map(release => release._id)).toEqual(['release-leap']);
  });

  it('counts timezone-aware day boundaries across DST', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateDiff: {
              startDate: '$occurredAt',
              endDate: '$nextAt',
              unit: 'day',
              timezone: 'America/New_York',
            },
          },
          1,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-dst']);
  });

  it('returns null for a null date', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateDiff: {
              startDate: '$occurredAt',
              endDate: '$nextAt',
              unit: 'day',
            },
          },
          null,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-null']);
  });

  it('rejects an invalid unit', async () => {
    const operation = fixture.collection.find({
      $expr: {
        $dateDiff: {
          startDate: '$occurredAt',
          endDate: '$nextAt',
          unit: 'fortnight',
        },
      },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 9 });
  });
});
