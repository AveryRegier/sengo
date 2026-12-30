import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateFromParts query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('constructs calendar dates with carry-over and timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateFromParts: {
              year: '$releaseYear',
              month: '$releaseMonth',
              day: 31,
              hour: 25,
              timezone: 'America/New_York',
            },
          },
          new Date('2024-03-03T06:00:00.000Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
  });

  it('constructs ISO week dates', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateFromParts: {
              isoWeekYear: 2021,
              isoWeek: 1,
              isoDayOfWeek: 7,
              hour: 12,
            },
          },
          new Date('2021-01-10T12:00:00.000Z'),
        ],
      },
    } as any).toArray();

    expect(found).toHaveLength(4);
  });

  it('returns null for a missing component', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $dateFromParts: { year: '$releaseYear', month: '$missingMonth' } },
          null,
        ],
      },
    } as any).toArray();

    expect(found).toHaveLength(4);
  });

  it('rejects mixed calendar and ISO date fields', async () => {
    const operation = fixture.collection.find({
      $expr: { $dateFromParts: { year: 2024, isoWeek: 4 } },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 40489 });
  });
});
