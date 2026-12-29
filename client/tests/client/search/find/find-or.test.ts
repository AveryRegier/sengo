import { describe, it, expect, beforeEach } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { SengoCollection } from '../../../../src/client/collection';
import Chance from 'chance';
import { WithId } from '../../../../src/types';
import { S3 } from '@aws-sdk/client-s3';
import { S3CollectionStore } from '../../../../src/repository';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

const chance = new Chance();

type TestDoc = {
  name: string;
  age: number;
  email: string;
};

describe('SengoCollection $or operator support', () => {
  // Similar setup as in find-in.test.ts
  // Use Chance to generate random data and S3BucketSimulator for S3 interactions
  // Insert documents into the collection
   let client: SengoClient;
   let collection: SengoCollection<TestDoc>;
   let docs: WithId<TestDoc>[];
   let s3sim: S3BucketSimulator;
   let s3Client: { send: (cmd: any) => any };
 
   beforeEach(async () => {
     s3sim = new S3BucketSimulator();
     s3Client = { send: s3sim.handleCommand.bind(s3sim) };
     client = new SengoClient();
     collection = client.db('s3').collection<TestDoc>('people');
     (collection.store as any).s3 = s3Client;
       // Mock S3 send method to simulate S3 behavior
     // Insert random documents
     docs = [];
     for (let i = 0; i < 10; i++) {
       const doc = {
         name: chance.name(),
         age: chance.age(),
         email: chance.email(),
       };
       const result = await collection.insertOne(doc);
       docs.push({ ...doc, _id: result.insertedId });
     }
   });
 
   it('finds documents using $or operator', async () => {
        const conditions = docs.slice(0, 3).map(d => ({ name: d.name }));
        const found = await collection.find({ $or: conditions }).toArray();
        expect(found.length).toBe(3);
        expect(found.map(d => d.name).sort()).toEqual(conditions.map(c => c.name).sort());
    });

    it('finds documents using $or operator after creating an index', async () => {
        const indexName = await collection.createIndex({ name: 1 });
        s3sim.clearAccessLog();
        const conditions = docs.slice(0, 3).map(d => ({ name: d.name }));
        const found = await collection.find({ $or: conditions }).toArray();
        expect(found.length).toBe(3);
        expect(found.map(d => d.name).sort()).toEqual(conditions.map(c => c.name).sort());
        expect(s3sim.getIndexAccessLog().filter(log => log.indexOf(indexName) !== -1).length).toBe(3);
    });

    it('indexes common equality fields inside OR operator expressions', async () => {
        await collection.insertOne({ _id: 'or-eq', name: 'or-eq-name', age: 20, email: 'eq@example.com' });
        await collection.insertOne({ _id: 'or-in', name: 'or-in-name', age: 21, email: 'in@example.com' });
        await collection.createIndex({ name: 1 });
        s3sim.clearLogs();

        const found = await collection.find({
          $and: [
            { $or: [
              { name: { $eq: 'or-eq-name' } },
              { name: { $in: ['or-in-name'] } },
            ] },
            { age: { $gte: 20 } },
          ],
        }).toArray();

        expect(found.map(doc => doc._id).sort()).toEqual(['or-eq', 'or-in']);
        expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
        expect(s3sim.getIndexAccessLog()).toHaveLength(2);
    });

    it('counts a fully indexable OR without loading documents', async () => {
        await collection.insertOne({ _id: 'count-or-a', name: 'count-or-a', age: 20, email: 'a@example.com' });
        await collection.insertOne({ _id: 'count-or-b', name: 'count-or-b', age: 21, email: 'b@example.com' });
        await collection.createIndex({ name: 1 });
        s3sim.clearLogs();

        const explain = await collection.countDocuments({
          $or: [
            { name: { $eq: 'count-or-a' } },
            { name: { $in: ['count-or-b'] } },
          ],
        }, { explain: 'executionStats' });

        expect(explain.result).toBe(2);
        expect(explain.executionStats?.documentsLoaded).toBe(0);
        expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
          expect.objectContaining({ field: '$or', appliedAt: 'index' }),
        ]));
        expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
    });
});