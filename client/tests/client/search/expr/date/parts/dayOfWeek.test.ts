import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dayOfWeek query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('extracts UTC day of week', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $dayOfWeek: '$occurredAt' }, 1] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('extracts day of week with timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $dayOfWeek: { date: '$occurredAt', timezone: '+02:00' } },
          2,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('returns null for null dates', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $dayOfWeek: '$occurredAt' }, null] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-null']);
  });

  it('rejects non-date input', async () => {
    const operation = fixture.collection.find({
      $expr: { $dayOfWeek: 'not-a-date' },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16006 });
  });
});
