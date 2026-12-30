import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateToString query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('formats dates with timezone and custom fields', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateToString: {
              date: '$occurredAt',
              format: '%Y/%m/%d %H:%M:%S.%L %z',
              timezone: '+05:30',
            },
          },
          '2024/03/01 05:15:12.345 +0530',
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
  });

  it('returns null or configured fallbacks for null and missing dates', async () => {
    const missing = await fixture.collection.find({
      $expr: {
        $eq: [
          { $dateToString: { date: '$missingDate', format: '%Y' } },
          null,
        ],
      },
    } as any).toArray();
    const onNull = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateToString: {
              date: '$occurredAt',
              onNull: 'unscheduled',
            },
          },
          'unscheduled',
        ],
      },
    } as any).toArray();

    expect(missing).toHaveLength(4);
    expect(onNull.map(release => release._id)).toEqual(['release-null']);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ channel: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      channel: 'stable',
      $expr: {
        $eq: [
          {
            $dateToString: {
              date: '$occurredAt',
              format: '%Y/%m/%d',
            },
          },
          '2024/02/29',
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
