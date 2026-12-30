import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$minute query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('extracts UTC minute', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $minute: '$occurredAt' }, 5] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('extracts minute with timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $minute: { date: '$occurredAt', timezone: '+02:00' } },
          5,
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-boundary']);
  });

  it('returns null for null dates', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $minute: '$occurredAt' }, null] },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-null']);
  });

  it('rejects non-date input', async () => {
    const operation = fixture.collection.find({
      $expr: { $minute: 'not-a-date' },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16006 });
  });
});
