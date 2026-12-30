import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateAdd query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('adds calendar units and null-propagates', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateAdd: {
              startDate: '$occurredAt',
              unit: 'day',
              amount: 2,
            },
          },
          new Date('2024-03-02T23:45:12.345Z'),
        ],
      },
    } as any).toArray();
    const nullResult = await fixture.collection.find({
      $expr: {
        $eq: [
          { $dateAdd: { startDate: '$occurredAt', unit: 'hour', amount: 1 } },
          null,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
    expect(nullResult.map(release => release._id)).toEqual(['release-null']);
  });

  it('uses timezone-aware calendar math across DST', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateAdd: {
              startDate: '$occurredAt',
              unit: 'day',
              amount: 1,
              timezone: 'America/New_York',
            },
          },
          new Date('2021-03-14T14:00:00.000Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-dst']);
  });

  it('rejects an invalid unit', async () => {
    const operation = fixture.collection.find({
      $expr: {
        $dateAdd: {
          startDate: '$occurredAt',
          unit: 'fortnight',
          amount: 1,
        },
      },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 9 });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ channel: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      channel: 'stable',
      $expr: {
        $eq: [
          {
            $dateAdd: {
              startDate: '$occurredAt',
              unit: 'day',
              amount: 2,
            },
          },
          new Date('2024-03-02T23:45:12.345Z'),
        ],
      },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(release => release._id)).toEqual(['release-leap']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
