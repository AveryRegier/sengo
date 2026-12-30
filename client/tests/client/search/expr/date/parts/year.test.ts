import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$year query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('extracts UTC year', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $year: '$occurredAt' }, 2021] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual([
      'release-boundary',
      'release-dst',
    ]);
  });

  it('extracts year with timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $year: { date: '$occurredAt', timezone: '+02:00' } },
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
      $expr: { $eq: [{ $year: '$occurredAt' }, null] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-null']);
  });

  it('rejects non-date input', async () => {
    const operation = fixture.collection.find({
      $expr: { $year: 'not-a-date' },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16006 });
  });
});
