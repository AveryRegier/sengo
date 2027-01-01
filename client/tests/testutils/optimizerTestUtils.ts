import { expect } from 'vitest';
import { SengoClient } from '../../src/client/client';
import type { SengoCollection } from '../../src/client/collection';
import type { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

export function countDocumentGets(simulator: S3BucketSimulator): number {
  return simulator.getDocumentGets().length;
}

export function countCollectionListRequests(
  simulator: S3BucketSimulator,
  requests?: Array<{ name: string; prefix?: string }>,
  collectionName?: string,
): number {
  if (requests) {
    return requests.filter(request =>
      request.name === 'ListObjectsV2Command' &&
      request.prefix?.includes('/data/')
    ).length;
  }
  return simulator.getCollectionListRequests(collectionName).length;
}

export function countIndexEntryGets(simulator: S3BucketSimulator): number {
  return simulator.getIndexEntryGets().length;
}

export function replaceIndexMetadata(
  simulator: S3BucketSimulator,
  collectionName: string,
  indexName: string,
  change: (metadata: Record<string, any>) => void,
): void {
  const key = `${collectionName}/indices/${indexName}.json`;
  const metadata = JSON.parse(simulator.dump()[key]);
  change(metadata);
  simulator.putObject(key, JSON.stringify(metadata));
}

export function coldCollection<T>(
  databaseName: string,
  collectionName: string,
  simulator: S3BucketSimulator,
): SengoCollection<T> {
  const cold = new SengoClient().db(databaseName)
    .collection<T>(collectionName);
  (cold.store as any).s3 = {
    send: (command: any) => simulator.handleCommand(command),
  };
  return cold;
}

export function expectDocumentGets(
  simulator: S3BucketSimulator,
  count: number,
): void {
  expect(countDocumentGets(simulator), 'S3 document GET count').toBe(count);
}

export function expectWinningIndex(explain: any, indexName: string): void {
  expect(explain.queryPlanner.winningPlan.indexName).toBe(indexName);
}
