import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from './S3BucketSimulator';

describe('S3BucketSimulator conditional operations', () => {
  it('can model content-derived ETags that repeat after A to B to A', async () => {
    const sim = new S3BucketSimulator({ etagMode: 'content' });
    const put = (body: string) => sim.handleCommand(new PutObjectCommand({ Bucket: 'bucket', Key: 'key', Body: body }));
    const first = await put('A');
    const second = await put('B');
    const third = await put('A');

    expect(first.ETag).not.toBe(second.ETag);
    expect(third.ETag).toBe(first.ETag);
    await expect(sim.handleCommand(new PutObjectCommand({
      Bucket: 'bucket', Key: 'key', Body: 'stale', IfMatch: first.ETag,
    }))).resolves.toBeDefined();
    expect(sim.getFile('key')).toBe('stale');
  });

  it('rejects a stale conditional delete without deleting the current owner', async () => {
    const sim = new S3BucketSimulator({ etagMode: 'content' });
    const first = sim.putObject('claims/a', 'first owner');
    sim.putObject('claims/a', 'second owner');

    await expect(Promise.resolve().then(() => sim.handleCommand(new DeleteObjectCommand({
      Bucket: 'bucket', Key: 'claims/a', IfMatch: first.ETag,
    })))).rejects.toMatchObject({ name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
    expect(sim.getFile('claims/a')).toBe('second owner');
  });

  it('deletes only when a conditional delete matches the current ETag', async () => {
    const sim = new S3BucketSimulator({ etagMode: 'content' });
    const current = sim.putObject('claims/a', 'owner');
    await sim.handleCommand(new DeleteObjectCommand({ Bucket: 'bucket', Key: 'claims/a', IfMatch: current.ETag }));
    expect(sim.getFile('claims/a')).toBeUndefined();
  });

  it('supports existence-conditional delete and rejects an absent key', async () => {
    const sim = new S3BucketSimulator();
    sim.putObject('claims/a', 'owner');
    const command = new DeleteObjectCommand({ Bucket: 'bucket', Key: 'claims/a', IfMatch: '*' });
    await sim.handleCommand(command);
    await expect(Promise.resolve().then(() => sim.handleCommand(command))).rejects.toMatchObject({ name: 'PreconditionFailed' });
  });

  it('preserves unconditional delete behavior for a missing key', () => {
    const sim = new S3BucketSimulator();
    expect(sim.deleteObject('missing')).toEqual({ DeleteMarker: false });
  });

  it('provides focused document, index-entry, and collection-list access helpers', () => {
    const sim = new S3BucketSimulator();
    sim.putObject('ranked-plans/data/a.json', '{}');
    sim.putObject('ranked-plans/indices/kind_1/a.json', '["a"]');
    sim.putObject('other/data/b.json', '{}');

    sim.getObject('ranked-plans/data/a.json');
    sim.getObject('ranked-plans/indices/kind_1/a.json');
    sim.headObject('ranked-plans/data/a.json');
    sim.deleteObject('ranked-plans/data/unused.json');
    sim.listObjectsV2('ranked-plans/data/');
    sim.listObjectsV2('ranked-plans/indices/');

    expect(sim.getDocumentGets()).toHaveLength(1);
    expect(sim.getDocumentHeads()).toHaveLength(1);
    expect(sim.getDocumentPuts()).toHaveLength(2);
    expect(sim.getDocumentDeletes()).toHaveLength(1);
    expect(sim.getIndexEntryGets()).toHaveLength(1);
    expect(sim.getIndexGets('/indices/kind_1/')).toHaveLength(1);
    expect(sim.getIndexPuts('/indices/kind_1/')).toHaveLength(1);
    expect(sim.getCollectionListRequests('ranked-plans')).toHaveLength(1);
    expect(sim.getCollectionListRequests('other')).toHaveLength(0);
    expect(sim.getCollectionListRequests()).toHaveLength(1);
    expect(sim.getIndexListRequests()).toHaveLength(1);
  });

  it('paginates listings by default and resumes after the last returned key', () => {
    const sim = new S3BucketSimulator();
    for (let i = 0; i < 1001; i++) {
      sim.putObject(`data/${String(i).padStart(4, '0')}`, '{}');
    }

    const first = sim.listObjectsV2(new ListObjectsV2Command({ Bucket: 'bucket', Prefix: 'data/' }));
    expect(first.Contents).toHaveLength(1000);
    expect(first.IsTruncated).toBe(true);
    const second = sim.listObjectsV2(new ListObjectsV2Command({
      Bucket: 'bucket', Prefix: 'data/', ContinuationToken: first.NextContinuationToken,
    }));
    expect(second.Contents.map(entry => entry.Key)).toEqual(['data/1000']);
    expect(second.IsTruncated).toBe(false);
  });

  it('counts common prefixes toward page size and respects MaxKeys', () => {
    const sim = new S3BucketSimulator({ pageSize: 2 });
    for (const key of ['data/a', 'data/b/one', 'data/b/two', 'data/c']) sim.putObject(key, '{}');
    const first = sim.listObjectsV2(new ListObjectsV2Command({
      Bucket: 'bucket', Prefix: 'data/', Delimiter: '/', MaxKeys: 1,
    }));
    expect(first.Contents.map(entry => entry.Key)).toEqual(['data/a']);
    const second = sim.listObjectsV2(new ListObjectsV2Command({
      Bucket: 'bucket', Prefix: 'data/', Delimiter: '/', ContinuationToken: first.NextContinuationToken,
    }));
    expect(second.CommonPrefixes).toEqual([{ Prefix: 'data/b/' }]);
    expect(second.Contents.map(entry => entry.Key)).toEqual(['data/c']);
    expect(second.KeyCount).toBe(2);
    expect(second.IsTruncated).toBe(false);
  });

  it('orders UTF-8 keys correctly across a page boundary', () => {
    const sim = new S3BucketSimulator({ pageSize: 1 });
    sim.putObject('data/\u{10000}', '{}');
    sim.putObject('data/\ue000', '{}');
    const first = sim.listObjectsV2(new ListObjectsV2Command({ Bucket: 'bucket', Prefix: 'data/' }));
    const second = sim.listObjectsV2(new ListObjectsV2Command({
      Bucket: 'bucket', Prefix: 'data/', ContinuationToken: first.NextContinuationToken,
    }));
    expect(first.Contents.map(entry => entry.Key)).toEqual(['data/\ue000']);
    expect(second.Contents.map(entry => entry.Key)).toEqual(['data/\u{10000}']);
  });

  it('attaches to a collection and tracks delayed concurrent requests', async () => {
    const client = new SengoClient();
    const sim = new S3BucketSimulator();
    const collection = client.db('s3').collection<{ _id: string; value: string }>('simulator-attach');
    sim.attach(collection);
    await collection.insertOne({ _id: 'a', value: 'test' });
    expect(sim.getFile('simulator-attach/data/a.json')).toBeDefined();
    sim.resetPeakRequests();
    sim.setRequestDelay(5);
    const command = () => new GetObjectCommand({ Bucket: 's3', Key: 'simulator-attach/data/a.json' });
    await Promise.all([sim.send(command()), sim.send(command())]);
    expect(sim.getPeakRequests()).toBe(2);
    expect(sim.getActiveRequests()).toBe(0);
    await client.close();
  });

  it('holds matching requests at a barrier until all parties arrive', async () => {
    const sim = new S3BucketSimulator();
    sim.putObject('data/a', '{}');
    const release = sim.barrierRequests(command => command instanceof GetObjectCommand, 2);
    const first = sim.send(new GetObjectCommand({ Bucket: 'bucket', Key: 'data/a' }));
    await Promise.resolve();
    expect(sim.getActiveRequests()).toBe(1);
    const second = sim.send(new GetObjectCommand({ Bucket: 'bucket', Key: 'data/a' }));
    await Promise.all([first, second]);
    release();
    expect(sim.getActiveRequests()).toBe(0);
  });

  it('tracks only selected requests and records their order', async () => {
    const sim = new S3BucketSimulator();
    sim.putObject('data/a', '{}');
    sim.setRequestDelay(5);
    sim.trackRequests(command => command instanceof GetObjectCommand);
    await Promise.all([
      sim.send(new GetObjectCommand({ Bucket: 'bucket', Key: 'data/a' })),
      sim.send(new ListObjectsV2Command({ Bucket: 'bucket', Prefix: 'data/' })),
    ]);
    expect(sim.getPeakRequests()).toBe(1);
    expect(sim.getRequests().map(request => request.name)).toEqual([
      'GetObjectCommand', 'ListObjectsV2Command',
    ]);
    sim.clearLogs();
    expect(sim.getRequests()).toEqual([]);
  });

  it('accepts a custom handler when attaching a collection', async () => {
    const client = new SengoClient();
    const sim = new S3BucketSimulator();
    const collection = client.db('s3').collection<{ _id: string }>('simulator-failure');
    sim.attach(collection, async command => {
      if (command instanceof PutObjectCommand) throw new Error('injected failure');
      return sim.send(command);
    });
    await expect(collection.insertOne({ _id: 'a' })).rejects.toThrow('injected failure');
    await client.close();
  });
});
