import { getLogger } from 'sengo';
import type { SengoShell } from '../index.js';

type IndexDescription = {
  key: Record<string, 1 | -1>;
  name: string;
  unique?: true;
  finalFieldUnsafe?: boolean;
};

export class RebuildIndexCommand {
  name = 'rebuildIndex';
  description = 'Rebuild an index, or refresh stats for all collection indexes.';
  usage = 'rebuildIndex <indexName|--all>';
  details = ['--all rebuilds every existing secondary index to refresh build-time stats.'];

  async run(args: string[], shell: SengoShell) {
    const [indexArg, ...extraArgs] = args;
    if (!indexArg || extraArgs.length > 0) {
      console.log(`Usage: ${this.usage}`);
      return;
    }
    const isQuoted = indexArg.length >= 2
      && (
        (indexArg.startsWith('"') && indexArg.endsWith('"'))
        || (indexArg.startsWith("'") && indexArg.endsWith("'"))
      );
    const indexName = isQuoted ? indexArg.slice(1, -1) : indexArg;
    if (!shell.currentCollection) {
      console.log('No collection selected. Use connect and use first.');
      return;
    }

    try {
      const indexes = await shell.currentCollection.listIndexes() as IndexDescription[];
      if (indexName === '--all') {
        const secondaryIndexes = indexes.filter(candidate => candidate.name !== '_id_');
        let rebuilt = 0;
        for (const index of secondaryIndexes) {
          try {
            await this.rebuild(index, shell);
            rebuilt += 1;
            console.log(`Refreshed index stats: ${index.name}`);
          } catch (err) {
            console.error(
              `Error refreshing index stats for ${index.name}:`,
              err instanceof Error ? err.message : err,
            );
            getLogger().error(err, 'Error refreshing index stats', { indexName: index.name });
          }
        }
        console.log(`Refreshed index stats for ${rebuilt} of ${secondaryIndexes.length} index(es).`);
        return;
      }
      const index = indexes.find(candidate => candidate.name === indexName);
      if (!index) {
        console.log(`Index not found: ${indexName}`);
        return;
      }
      if (index.name === '_id_') {
        console.log('The _id index cannot be rebuilt.');
        return;
      }

      await this.rebuild(index, shell);
      console.log(`Rebuilt index: ${index.name}`);
    } catch (err) {
      console.error(`Error rebuilding index ${indexName}:`, err instanceof Error ? err.message : err);
      getLogger().error(err, 'Error rebuilding index', { indexName });
    }
  }

  private async rebuild(index: IndexDescription, shell: SengoShell): Promise<void> {
    await shell.currentCollection!.dropIndex(index.name);
    await shell.currentCollection!.createIndex(index.key, {
      ...(index.unique !== undefined ? { unique: index.unique } : {}),
      ...(index.finalFieldUnsafe !== undefined
        ? { finalFieldUnsafe: index.finalFieldUnsafe }
        : {}),
    });
  }
}
