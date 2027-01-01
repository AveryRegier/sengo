import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { SengoCollection } from '../../../src/client/collection';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';
import { ObjectId } from 'bson';

type TaskDoc = {
  status: string;
  priority: number;
};

describe('countDocuments', () => {
  let client: SengoClient;
  let collection: SengoCollection<TaskDoc>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('memory').collection<TaskDoc>('tasks');

    await collection.insertOne({ status: 'active', priority: 2 });
    await collection.insertOne({ status: 'active', priority: 5 });
    await collection.insertOne({ status: 'pending', priority: 1 });
  });

  it('counts only documents matching the filter', async () => {
    // Arrange
    const filter = { status: 'active' };

    // Act
    const count = await collection.countDocuments(filter);

    // Assert
    expect(count).toBe(2);
  });

  it('returns total count for an empty filter', async () => {
    // Act
    const count = await collection.countDocuments({});

    // Assert
    expect(count).toBe(3);
  });

  it('returns total count when called without a filter', async () => {
    // Act
    const count = await collection.countDocuments();

    // Assert
    expect(count).toBe(3);
  });

  it('returns zero when no documents match the filter', async () => {
    // Arrange
    const filter = { status: 'done' };

    // Act
    const count = await collection.countDocuments(filter);

    // Assert
    expect(count).toBe(0);
  });

  it('applies skip before counting', async () => {
    // Arrange
    const filter = { status: 'active' };

    // Act
    const count = await collection.countDocuments(filter, { skip: 1 });

    // Assert
    expect(count).toBe(1);
  });

  it('applies limit after skip when both are set', async () => {
    // Arrange
    const filter = { status: { $in: ['active', 'pending'] } };

    // Act
    const count = await collection.countDocuments(filter, { skip: 1, limit: 1 });

    // Assert
    expect(count).toBe(1);
  });

  it('returns explain output when explain is requested', async () => {
    // Arrange
    await collection.createIndex({ status: 1 });

    // Act
    const explain = await collection.countDocuments(
      { status: 'active' },
      { explain: 'executionStats' },
    ) as any;

    // Assert
    expect(explain.ok).toBe(1);
    expect(explain.command.type).toBe('countDocuments');
    expect(explain.queryPlanner).toBeDefined();
    expect(explain.executionStats).toBeDefined();
    expect(explain.result).toBe(2);
  });
});

describe('countDocuments S3 optimization', () => {
  let client: SengoClient;
  let collection: SengoCollection<TaskDoc>;
  let s3sim: S3BucketSimulator;
  let sendMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    sendMock = vi.fn(async (cmd: any) => {
      return s3sim.handleCommand(cmd);
    });

    client = new SengoClient();
    collection = client.db('s3').collection<TaskDoc>('tasks');
    (collection.store as any).s3 = { send: sendMock };

    await collection.insertOne({ status: 'active', priority: 2 });
    await collection.insertOne({ status: 'active', priority: 5 });
    await collection.insertOne({ status: 'pending', priority: 1 });
    await collection.createIndex({ status: 1 });

    s3sim.clearLogs();
    sendMock.mockClear();
  });

  it('counts from index keys without loading documents when filter is fully index-resolvable', async () => {
    // Act
    const count = await collection.countDocuments({ status: 'active' });

    // Assert
    expect(count).toBe(2);

    const logs = s3sim.getLogs();
    const dataFileReads = logs.filter(log => log.key.includes('/data/'));
    expect(dataFileReads.length).toBe(0);

    const indexReads = logs.filter(log => log.key.includes('/indices/status_1/active.json'));
    expect(indexReads.length).toBeGreaterThan(0);

    const dataPrefixLists = sendMock.mock.calls.filter(([cmd]: any[]) => {
      return cmd?.constructor?.name === 'ListObjectsV2Command' && cmd?.input?.Prefix === 'tasks/data/';
    });
    expect(dataPrefixLists.length).toBe(0);
  });

  it('reports documentsLoaded: 0 in executionStats for index-only count explain', async () => {
    // Act
    const explain = await collection.countDocuments(
      { status: 'active' },
      { explain: 'executionStats' },
    ) as any;

    // Assert
    expect(explain.ok).toBe(1);
    expect(explain.command.type).toBe('countDocuments');
    expect(explain.executionStats).toBeDefined();
    expect(explain.executionStats.stage).toBe('INDEX_LOOKUP');
    expect(explain.executionStats.documentsLoaded).toBe(0);
    expect(explain.result).toBe(2);
  });

  it('falls back to loading candidate documents when query includes fields outside the selected index', async () => {
    // Act
    const count = await collection.countDocuments({
      status: 'active',
      priority: { $gt: 2 },
    });

    // Assert
    expect(count).toBe(1);

    const logs = s3sim.getLogs();
    const dataFileReads = logs.filter(log => log.key.includes('/data/'));
    expect(dataFileReads.length).toBeGreaterThan(0);
  });

  it('counts $in candidates from a non-unique index without loading documents', async () => {
    const explain = await collection.countDocuments(
      { status: { $in: ['active', 'pending', 'active'] } },
      { explain: 'executionStats' },
    );
    expect(explain.result).toBe(3);
    expect(explain.executionStats?.documentsLoaded).toBe(0);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
  });

  it('keeps ObjectId reference counts, distinct, and skip on exact index paths', async () => {
    const references = client.db('s3').collection<{ value: unknown }>(
      'reference-counts',
    );
    (references.store as any).s3 = { send: sendMock };
    const id = new ObjectId(
      '66c000000000000000000020',
    );
    await references.insertMany([
      { _id: 'object-id', value: id },
      { _id: 'hex-string', value: id.toHexString() },
      { _id: 'other', value: 'other' },
    ]);
    await references.createIndex({ value: 1 });

    s3sim.clearLogs();
    const count = await references.countDocuments(
      { value: id.toHexString() },
      { explain: 'executionStats' },
    );
    expect(count.result).toBe(2);
    expect(count.executionStats?.documentsLoaded).toBe(0);
    expect(count.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          indexEffect: expect.objectContaining({ kind: 'exact' }),
        }),
      ]),
    );
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);

    s3sim.clearLogs();
    const values = await references.distinct('value', {
      value: id.toHexString(),
    });
    expect(values).toEqual([id.toHexString()]);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);

    s3sim.clearLogs();
    const skipped = await references.find(
      { value: id },
      { skip: 1, limit: 1 },
    ).toArray();
    expect(skipped).toHaveLength(1);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('loads documents for collision-prone equality lookup keys', async () => {
    const typed = client.db('s3').collection<{ value: unknown }>('typed-values');
    (typed.store as any).s3 = { send: sendMock };
    const date = new Date('2025-01-02T03:04:05.000Z');
    await typed.insertMany([
      { _id: 'number', value: 7 },
      { _id: 'numeric-string', value: '7' },
      { _id: 'date', value: date },
      { _id: 'date-string', value: String(date) },
      { _id: 'object-a', value: { kind: 'a' } },
      { _id: 'object-b', value: { kind: 'b' } },
      { _id: 'array', value: ['whole'] },
    ]);
    await typed.createIndex({ value: 1 });

    for (const value of [
      '7',
      String(date),
      { kind: 'a' },
    ]) {
      s3sim.clearLogs();
      const result = await typed.countDocuments(
        { value },
        { explain: 'executionStats' },
      );
      expect(result.result).toBe(1);
      expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
      expect(result.executionStats?.documentsLoaded).toBeGreaterThan(0);
      expect(result.executionStats?.expressionStats).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operator: '$eq',
            indexEffect: expect.objectContaining({ kind: 'narrowing' }),
          }),
        ]),
      );
    }

    s3sim.clearLogs();
    const narrowedIn = await typed.countDocuments(
      { value: { $in: ['7', String(date)] } },
      { explain: 'executionStats' },
    );
    expect(narrowedIn.result).toBe(2);
    expect(narrowedIn.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(s3sim.getDocumentAccessLog()).toHaveLength(4);
    expect(narrowedIn.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operator: '$in',
          indexEffect: expect.objectContaining({ kind: 'narrowing' }),
        }),
      ]),
    );

    s3sim.clearLogs();
    const values = await typed.distinct('value', { value: 7 });
    expect(values).toEqual([7]);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
  });

  it('applies skip after verification for narrowing index candidates', async () => {
    const typed = client.db('s3').collection<{ value: unknown }>('typed-skip');
    (typed.store as any).s3 = { send: sendMock };
    await typed.insertMany([
      { _id: 'numeric-first', value: 7 },
      { _id: 'string-false-positive', value: '7' },
      { _id: 'numeric-second', value: 7 },
      { _id: 'unrelated', value: 8 },
    ]);
    await typed.createIndex({ value: 1 });
    s3sim.clearLogs();

    const result = await typed.find(
      { value: 7 },
      { skip: 1, limit: 1, explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id)).toEqual(['numeric-second']);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operator: '$eq',
          indexEffect: expect.objectContaining({ kind: 'narrowing' }),
        }),
      ]),
    );
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);
  });

  it('counts $in with a compound index final-field filter without loading documents', async () => {
    await collection.dropIndex('status_1');
    await collection.createIndex({ status: 1, priority: 1 });
    s3sim.clearLogs();
    const explain = await collection.countDocuments(
      { status: { $in: ['active', 'pending'] }, priority: { $gte: 2 } },
      { explain: 'executionStats' },
    );
    expect(explain.result).toBe(2);
    expect(explain.executionStats?.documentsLoaded).toBe(0);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
  });

  it('uses an equality partition before counting residual inequality matches', async () => {
    expect(await collection.countDocuments({ status: { $in: ['active'], $ne: 'active' } })).toBe(0);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
  });
});
