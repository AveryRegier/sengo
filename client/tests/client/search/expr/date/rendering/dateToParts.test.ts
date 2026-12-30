import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateToParts query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('returns calendar and ISO date parts', async () => {
    const calendar = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateToParts: {
              date: '$occurredAt',
              timezone: 'America/New_York',
            },
          },
          {
            year: 2024,
            month: 2,
            day: 29,
            hour: 18,
            minute: 45,
            second: 12,
            millisecond: 345,
          },
        ],
      },
    } as any).toArray();
    const iso = await fixture.collection.find({
      $expr: {
        $eq: [
          { $dateToParts: { date: '$occurredAt', iso8601: true } },
          {
            isoWeekYear: 2024,
            isoWeek: 9,
            isoDayOfWeek: 4,
            hour: 23,
            minute: 45,
            second: 12,
            millisecond: 345,
          },
        ],
      },
    } as any).toArray();

    expect(calendar.map(release => release._id)).toEqual(['release-leap']);
    expect(iso.map(release => release._id)).toEqual(['release-leap']);
  });

  it('returns null for a missing date', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{ $dateToParts: { date: '$missingDate' } }, null],
      },
    } as any).toArray();

    expect(found).toHaveLength(4);
  });

  it('rejects non-date input', async () => {
    const operation = fixture.collection.find({
      $expr: { $dateToParts: { date: 'broken' } },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16006 });
  });
});
