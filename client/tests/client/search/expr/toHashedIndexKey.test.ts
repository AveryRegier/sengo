import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Long } from 'bson';
import Chance from 'chance';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

const expectedHashes: [number, string, string, string, string][] = [
  [101, '8094459862565558987', '7810844598041866502', '-8827005315156787459', '-2114167331430617530'],
  [102, '2460854133549378132', '9130411871903889536', '5879646626157746615', '-5105002683718489660'],
  [103, '-5791601934606386760', '-3893627505401104051', '-1230561153667327824', '-3491167237145058129'],
  [104, '3314587934922098542', '-6299168320566499521', '-7181466905394332121', '116759302024684578'],
  [105, '5770199821601797633', '-1626912625766276239', '-920628071714534803', '7654348140597517589'],
  [106, '485182574559023737', '-315929237862799908', '7597473285871707080', '3785148127600041595'],
  [107, '-8914660594508914942', '5556160448532300722', '7659240788513638041', '1965996392033608399'],
  [108, '-1976539300050571029', '-1143265578105151536', '8872651716928826916', '-5101707989655156604'],
  [109, '4377348715057257365', '-3092165397407295534', '7349945533460333315', '-1117883640598902515'],
  [110, '5369776618232280137', '6241870961462616029', '-1719701302520715375', '-2089572401365064589'],
  [111, '-4346105138616020920', '-4239045366881198276', '-5636540416235438945', '-7623114879808760518'],
  [112, '4169991637284448535', '-6250284573705537330', '-4583458512408324696', '7141228641840322241'],
];

describe('$toHashedIndexKey query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('hashed-index-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns hashed index key in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $toHashedIndexKey: 'Serving Bowl' } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $toHashedIndexKey: '$name' }, { $literal: Long.fromString('6229254032731590272') }] },
    }).toArray();
    expect(projected).toEqual([{ result: Long.fromString('-8566878483124405133') }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([null, '$missing'])('hashes %j to an exact 64-bit value', async input => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{ $toHashedIndexKey: input }, { $literal: Long.fromString('2338878944348059895') }],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each(expectedHashes)('hashes generated values for seed %i exactly', async (seed, ...expected) => {
    const chance = new Chance(seed);
    const text = chance.string({ length: seed - 98, pool: 'abcXYZ0123456789-_' });
    const number = chance.integer({ min: -1000000000, max: 1000000000 });
    const inputs = [text, number, { label: text, count: number }, [text, number]];

    for (const [index, input] of inputs.entries()) {
      const expression = { $toHashedIndexKey: { $literal: input } };
      const found = await fixture.collection.find({
        $expr: { $and: [
          { $eq: [expression, { $literal: Long.fromString(expected[index]) }] },
          { $eq: [{ $type: expression }, 'long'] },
        ] },
      }).toArray();
      expect(found.map(doc => doc._id), `seed ${seed}, input ${index}`).toEqual(['r1', 'r2']);
    }

    const fraction = new Chance().integer({ min: 1000, max: 999000 }) / 1000000;
    const fractional = number + (number < 0 ? -fraction : fraction);
    const fractionalInputs = [fractional, { label: text, count: fractional }, [text, fractional]];
    for (const [index, input] of fractionalInputs.entries()) {
      const found = await fixture.collection.find({
        $expr: { $eq: [
          { $toHashedIndexKey: { $literal: input } },
          { $literal: Long.fromString(expected[index + 1]) },
        ] },
      }).toArray();
      expect(found.map(doc => doc._id), `seed ${seed}, input ${index}, fraction ${fraction}`).toEqual(['r1', 'r2']);
    }
  });

  it('filters generated field values with an indexed companion filter', async () => {
    const seed = new Chance().natural({ max: 0xffffffff });
    const chance = new Chance(seed);
    const samples = Array.from({ length: 10 }, (_, index) => ({
      _id: `sample-${index}`,
      name: `${chance.string({ length: 15, pool: 'abcXYZ0123456789-_' })}-${index}`,
      description: '',
      scores: [],
      pieces: index,
      decimal: index,
    }));
    await fixture.collection.insertMany(samples);
    const target = chance.pickone(samples);
    const expression = { $eq: [
      { $toHashedIndexKey: '$name' },
      { $toHashedIndexKey: { $literal: target.name } },
    ] };
    const query = { _id: { $in: samples.map(sample => sample._id) }, $expr: expression };
    const found = await fixture.collection.find(query).toArray();
    expect(found.map(doc => doc._id), `seed ${seed}`).toEqual([target._id]);

    const absent = `${target.name}-absent`;
    const missing = await fixture.collection.find({
      _id: { $in: samples.map(sample => sample._id) },
      $expr: { $eq: [
        { $toHashedIndexKey: '$name' },
        { $toHashedIndexKey: { $literal: absent } },
      ] },
    }).toArray();
    expect(missing, `seed ${seed}`).toEqual([]);

    await fixture.collection.createIndex({ name: 1, pieces: 1 });
    fixture.s3sim.clearLogs();
    const indexed = await fixture.collection.find({
      name: target.name,
      $expr: expression,
    }, { sort: { pieces: 1 }, limit: 1 }).toArray();
    expect(indexed.map(doc => doc._id), `seed ${seed}`).toEqual([target._id]);
    expect(fixture.s3sim.getDocumentGets()).toHaveLength(1);
  });
});
