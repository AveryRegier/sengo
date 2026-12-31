import { describe, it, expect } from 'vitest';
import { spawn } from 'child_process';
import path from 'path';

describe('Sengo Shell exit/quit commands', () => {
  const shellPath = path.resolve(__dirname, '../dist/index.js');
  const isolatedEnvironment = (): NodeJS.ProcessEnv => {
    const env = { ...process.env };
    delete env.S3_BUCKET;
    return env;
  };
  const runShell = (inputs: string[]) => {
    return new Promise<{ output: string, code: number | null }>((resolve) => {
      const proc = spawn('node', [shellPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: isolatedEnvironment(),
      });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { output += data.toString(); });
      let exited = false;
      const timeout = setTimeout(() => { if (!exited) proc.kill(); }, 2000);
      proc.on('exit', (code) => {
        exited = true;
        clearTimeout(timeout);
        resolve({ output, code });
      });
      // Write all inputs, then end stdin
      for (const line of inputs) proc.stdin.write(line + '\n');
      proc.stdin.end();
    });
  };

  const scenarios = [
    { name: 'quit before connect', cmds: ['quit'], expect: /Goodbye!/, exit: true },
    { name: 'exit before connect', cmds: ['exit'], expect: /Goodbye!/, exit: true },
    { name: 'quit after connect', cmds: ['connect', 'quit'], expect: /Connected to repository: memory[\s\S]*Goodbye!/, exit: true },
    { name: 'exit after connect', cmds: ['connect', 'exit'], expect: /Connected to repository: memory[\s\S]*Goodbye!/, exit: true },
    { name: 'quit after use', cmds: ['connect', 'use test', 'quit'], expect: /Using collection: test[\s\S]*Goodbye!/, exit: true },
    { name: 'exit after use', cmds: ['connect', 'use test', 'exit'], expect: /Using collection: test[\s\S]*Goodbye!/, exit: true },
    { name: 'help before connect', cmds: ['help'], expect: /Available commands:[\s\S]*connect[\s\S]*close[\s\S]*use[\s\S]*help[\s\S]*exit[\s\S]*quit/, exit: false },
    { name: 'help after connect', cmds: ['connect', 'help'], expect: /Available commands:[\s\S]*connect[\s\S]*close[\s\S]*use[\s\S]*help[\s\S]*exit[\s\S]*quit/, exit: false },
    { name: 'help after use', cmds: ['connect', 'use test', 'help'], expect: /Available commands:[\s\S]*connect[\s\S]*close[\s\S]*use[\s\S]*help[\s\S]*explain[\s\S]*rebuildIndex[\s\S]*exit[\s\S]*quit[\s\S]*Collection methods:[\s\S]*deleteMany[\s\S]*deleteOne[\s\S]*find[\s\S]*findOne[\s\S]*insertMany[\s\S]*insertOne[\s\S]*updateMany/, exit: false },
    { name: 'explain help', cmds: ['help explain'], expect: /Usage: explain \[queryPlanner\|executionStats\|allPlansExecution\] <command> \[arguments\][\s\S]*executionStats/, exit: false },
    {
      name: 'rebuild index help',
      cmds: ['help rebuildIndex'],
      expect: /Usage: rebuildIndex <indexName\|--all>[\s\S]*refresh build-time stats/,
      exit: false,
    },
  ];

  for (const { name, cmds, expect: expected, exit } of scenarios) {
    it(name, async () => {
      const { output, code } = await runShell(cmds);
      expect(output).toMatch(expected);
      if (exit) {
        expect(code).toBe(0);
      }
      expect(output).not.toMatch(/No collection selected/);
      expect(output).not.toMatch(/Unknown command or method/);
    });
  }

  it('lists only public collection methods after selecting a collection', async () => {
    const { output, code } = await runShell(['connect memory', 'use foo', 'help']);
    expect(code).toBe(0);
    const methodsSection = output.split('Collection methods:')[1];
    expect(methodsSection).toBeDefined();
    const methods = Array.from(methodsSection.matchAll(/^  (\w+)\r?$/gm), match => match[1]);
    expect(methods).toEqual([
      'bulkWrite',
      'countDocuments',
      'createIndex',
      'deleteMany',
      'deleteOne',
      'distinct',
      'dropIndex',
      'estimatedDocumentCount',
      'find',
      'findOne',
      'findOneAndDelete',
      'findOneAndReplace',
      'findOneAndUpdate',
      'insertMany',
      'insertOne',
      'listIndexes',
      'replaceOne',
      'updateMany',
      'updateOne',
    ]);
  });

  it('runs a collection command with execution stats by default', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'insertOne {"_id":"a","priority":2}',
      'explain find {"priority":{"$gte":1}}',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('"type": "find"');
    expect(output).toContain('"executionStats"');
  });

  it('accepts an explain verbosity after explain', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'insertOne {"_id":"a","priority":2}',
      'explain queryPlanner find {"_id":"a"}',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('"queryPlanner"');
    expect(output).not.toContain('"executionStats"');
  });

  it('merges explain into existing collection options', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'insertOne {"_id":"a","priority":2}',
      'insertOne {"_id":"b","priority":1}',
      'explain find {} {"sort":{"priority":1},"limit":1}',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('"executionStats"');
    expect(output).toContain('"sortAppliedAfterLoad": true');
    expect(output).toContain('"limitAppliedAfterLoad": true');
  });

  it('rebuilds an existing collection index', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'insertOne {"_id":"a","status":"active"}',
      'createIndex {"status":1}',
      'rebuildIndex status_1',
      'find {"status":"active"}',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('Rebuilt index: status_1');
    expect(output).toContain('"_id": "a"');
  });

  it('preserves index options when rebuilding a quoted index name', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'insertOne {"_id":"a","category":"work","priority":2}',
      'createIndex {"category":1,"priority":1} {"unique":true,"finalFieldUnsafe":true}',
      'rebuildIndex "category_1_priority_1"',
      'listIndexes',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('Rebuilt index: category_1_priority_1');
    expect(output).toContain('"unique": true');
    expect(output).toContain('"finalFieldUnsafe": true');
  });

  it('does not create an index when the requested index is missing', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'rebuildIndex missing_1',
      'listIndexes',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('Index not found: missing_1');
    expect(output).not.toContain('"name": "missing_1"');
  });

  it('refreshes build-time stats for every secondary index', async () => {
    const { output, code } = await runShell([
      'connect memory',
      'use tasks',
      'insertOne {"_id":"a","status":"active","priority":2}',
      'insertOne {"_id":"b","status":"done","priority":1}',
      'createIndex {"status":1}',
      'createIndex {"priority":1}',
      'rebuildIndex --all',
      'listIndexes',
    ]);

    expect(code).toBe(0);
    expect(output).toContain('Refreshed index stats: status_1');
    expect(output).toContain('Refreshed index stats: priority_1');
    expect(output).toContain('Refreshed index stats for 2 of 2 index(es).');
    expect(output.match(/"collectionDocumentCount": 2/g)).toHaveLength(2);
  });
});
