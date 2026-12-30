import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$isoWeekYear query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('extracts UTC ISO week year', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $isoWeekYear: '$occurredAt' }, 2020] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('extracts ISO week year with timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $isoWeekYear: { date: '$occurredAt', timezone: '+02:00' } },
          2021,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual([
      'release-boundary',
      'release-dst',
    ]);
  });

  it('returns null for null dates', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $isoWeekYear: '$occurredAt' }, null] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-null']);
  });

  it('rejects non-date input', async () => {
    const operation = fixture.collection.find({
      $expr: { $isoWeekYear: 'not-a-date' },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16006 });
  });
});
