import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$isoWeek query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('extracts UTC ISO week', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $isoWeek: '$occurredAt' }, 53] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('extracts ISO week with timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $isoWeek: { date: '$occurredAt', timezone: '+02:00' } },
          1,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('returns null for null dates', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $isoWeek: '$occurredAt' }, null] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-null']);
  });

  it('rejects non-date input', async () => {
    const operation = fixture.collection.find({
      $expr: { $isoWeek: 'not-a-date' },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16006 });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ channel: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      channel: 'stable',
      $expr: { $eq: [{ $isoWeek: '$occurredAt' }, 9] },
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
