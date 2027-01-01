import { Decimal128, Double, Int32, Long } from 'bson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArithmeticFixture, type ArithmeticFixture } from './setup';

describe('BSON arithmetic operands', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it.each([
    ['Int32', new Int32(2)],
    ['Long', Long.fromString('9007199254740993')],
    ['Double', new Double(2.5)],
    ['Decimal128', Decimal128.fromString('2.5')],
  ])('rejects %s operands in arithmetic and math operators', async (type, value) => {
    const expressions = [
      { $add: [1, value] }, { $subtract: [1, value] },
      { $multiply: [1, value] }, { $divide: [1, value] },
      { $mod: [1, value] }, { $pow: [1, value] },
      { $log: [1, value] }, { $atan2: [1, value] },
      { $abs: value }, { $ceil: value }, { $sigmoid: value },
      { $sin: value }, { $round: [1, value] }, { $trunc: value },
      { $sum: [1, value] },
    ];
    for (const expression of expressions) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({
        code: 14,
        message: expect.stringContaining(`BSON ${type}`),
      });
      await expect(operation).rejects.toThrow(Object.keys(expression)[0]);
    }
  });

  it('rejects persisted BSON numbers in arrays and nested expressions', async () => {
    await fixture.collection.updateOne(
      { _id: 'batch-a' },
      {
        $set: {
          amounts: [1, Long.fromString('9007199254740993')],
          int: new Int32(2),
          double: new Double(2.5),
          decimal: Decimal128.fromString('2.5'),
        },
      },
    );

    for (const [expression, type] of [
      [{ $sum: '$amounts' }, 'Long'],
      [{ $add: [1, { $sum: '$amounts' }] }, 'Long'],
      [{ $sum: { $literal: [1, Decimal128.fromString('2.5')] } }, 'Decimal128'],
      [{ $add: ['$int', 1] }, 'Int32'],
      [{ $add: ['$double', 1] }, 'Double'],
      [{ $add: ['$decimal', 1] }, 'Decimal128'],
    ] as const) {
      await expect(fixture.collection.find({ $expr: expression }).toArray())
        .rejects.toMatchObject({
          code: 14,
          message: expect.stringContaining(`BSON ${type}`),
        });
    }
  });

  it('does not convert BSON operands before rejecting them', async () => {
    const value = {
      _bsontype: 'Long',
      toString: () => { throw new Error('unexpected coercion'); },
      valueOf: () => { throw new Error('unexpected coercion'); },
    };

    await expect(fixture.collection.find({
      $expr: { $sum: [1, { $literal: value }] },
    }).toArray()).rejects.toMatchObject({
      code: 14,
      message: expect.stringContaining('BSON Long'),
    });
  });

  it('preserves null propagation, numeric sums, and date arithmetic', async () => {
    const found = await fixture.collection.find({
      _id: 'batch-a',
      $expr: {
        $and: [
          { $eq: [{ $add: [null, new Int32(2)] }, null] },
          { $eq: [{ $add: ['$missing', 2] }, null] },
          { $eq: [{ $sum: [1, null, 'text', 2] }, 3] },
          { $eq: [{ $add: ['$scheduledAt', 1000] }, new Date('2026-01-01T00:00:01.000Z')] },
        ],
      },
    }).toArray();

    expect(found.map(document => document._id)).toEqual(['batch-a']);
  });

  it('does not load documents or evaluate expressions for an empty indexed candidate set', async () => {
    await fixture.collection.createIndex({ category: 1 });
    fixture.s3sim.clearLogs();

    const found = await fixture.collection.find({
      category: 'absent',
      $expr: { $sum: [1, new Int32(2)] },
    }).toArray();

    expect(found).toEqual([]);
    expect(fixture.s3sim.getDocumentGets()).toHaveLength(0);
  });
});
