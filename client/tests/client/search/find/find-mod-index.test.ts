import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Batch = {
  section: string;
  quantity: number | number[];
};

describe('$mod compound final-field index optimization', () => {
  let client: SengoClient;
  let collection: SengoCollection<Batch>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Batch>('mod-index-batches');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'one', section: 'work', quantity: 1 },
      { _id: 'four', section: 'work', quantity: 4 },
      { _id: 'five', section: 'work', quantity: 5 },
      { _id: 'eight', section: 'work', quantity: 8 },
      { _id: 'array', section: 'work', quantity: [8, 9] },
      { _id: 'other', section: 'personal', quantity: 9 },
    ]);
    await collection.createIndex({ section: 1, quantity: 1 });
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('filters complete final-field values before loading documents', async () => {
    const result = await collection.find(
      {
        section: 'work',
        quantity: { $mod: [4, 1] },
      },
      { sort: { _id: 1 }, explain: 'executionStats' },
    );

    expect(result.result?.map(batch => batch._id)).toEqual(['array', 'five', 'one']);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.documentsLoaded).toBe(3);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'quantity',
        operator: '$mod',
        implemented: true,
        appliedAt: 'index',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(3);
  });

  it('does not use an index unless $mod targets a compound final field', async () => {
    const result = await collection.find(
      { quantity: { $mod: [4, 1] } },
      { sort: { _id: 1 }, explain: 'executionStats' },
    );

    expect(result.result?.map(batch => batch._id)).toEqual(['array', 'five', 'one', 'other']);
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'quantity',
        operator: '$mod',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(6);
  });
});
