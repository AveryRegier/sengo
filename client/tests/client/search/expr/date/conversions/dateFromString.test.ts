import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../../src/errors';
import { createDateFixture, type DateFixture } from '../setup';

describe('$dateFromString query expression', () => {
  let fixture: DateFixture;

  beforeEach(async () => {
    fixture = await createDateFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('parses formatted strings with timezone', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateFromString: {
              dateString: '$displayDate',
              format: '%d/%m/%Y %H:%M:%S',
              timezone: '+02:00',
            },
          },
          new Date('2024-02-29T21:45:12.000Z'),
        ],
      },
    } as any).toArray();

    expect(found.map(release => release._id)).toEqual(['release-leap']);
  });

  it('uses onNull and onError fallbacks', async () => {
    const onNull = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateFromString: {
              dateString: '$displayDate',
              onNull: new Date('2000-01-01T00:00:00.000Z'),
              onError: null,
            },
          },
          new Date('2000-01-01T00:00:00.000Z'),
        ],
      },
    } as any).toArray();
    const onError = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $dateFromString: {
              dateString: 'not-a-date',
              onError: '$occurredAt',
            },
          },
          new Date('2024-02-29T23:45:12.345Z'),
        ],
      },
    } as any).toArray();

    expect(onNull.map(release => release._id)).toEqual(['release-null']);
    expect(onError.map(release => release._id)).toEqual(['release-leap']);
  });

  it('returns null for a missing date string without fallbacks', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{ $dateFromString: { dateString: '$missingDate' } }, null],
      },
    } as any).toArray();

    expect(found).toHaveLength(4);
  });

  it('rejects invalid input when onError is absent', async () => {
    const operation = fixture.collection.find({
      $expr: { $dateFromString: { dateString: 'broken' } },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241 });
  });
});
