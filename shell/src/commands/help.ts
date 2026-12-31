import type { SengoCollection } from 'sengo';
import type { SengoShell } from '../index.js';

type Collection = SengoCollection<unknown>;
type CollectionMethod = {
  [K in keyof Collection]: Collection[K] extends (...args: never[]) => unknown ? K : never
}[keyof Collection];

const collectionMethods: Record<CollectionMethod, true> = {
  bulkWrite: true,
  countDocuments: true,
  createIndex: true,
  distinct: true,
  deleteMany: true,
  deleteOne: true,
  dropIndex: true,
  estimatedDocumentCount: true,
  find: true,
  findOne: true,
  findOneAndDelete: true,
  findOneAndReplace: true,
  findOneAndUpdate: true,
  insertMany: true,
  insertOne: true,
  listIndexes: true,
  replaceOne: true,
  updateMany: true,
  updateOne: true,
};

function rightPad(value: string, width: number): string {
  if (value.length >= width) {
    return value;
  }
  return value + ' '.repeat(width - value.length);
}

export class HelpCommand {
  name: string;
  description: string;

  constructor() {
    this.name = 'help';
    this.description = 'Show help for all commands.';
  }

  async run(args: string[], shell: SengoShell) {
    const commandName = args[0];
    if (commandName) {
      const command = shell.commands[commandName] as {
        description?: string;
        usage?: string;
        details?: string[];
      } | undefined;
      if (!command) {
        console.log(`Unknown command: ${commandName}`);
        return;
      }
      if (command.description) {
        console.log(command.description);
      }
      if (command.usage) {
        console.log(`Usage: ${command.usage}`);
      }
      for (const detail of command.details ?? []) {
        console.log(detail);
      }
      return;
    }

    console.log('Available commands:');
    for (const cmdName of Object.keys(shell.commands)) {
      const cmd = shell.commands[cmdName];
      if (cmd && cmd.description) {
        console.log(`  ${rightPad(cmdName, 8)} - ${cmd.description}`);
      }
    }
    if (shell.currentCollection) {
      const methodNames = Object.keys(collectionMethods)
        .filter(name => typeof shell.currentCollection?.[name as CollectionMethod] === 'function')
        .sort((a, b) => a.localeCompare(b));
      if (methodNames.length) {
        console.log('\nCollection methods:');
        for (const name of methodNames) {
          console.log(`  ${name}`);
        }
      }
    }
  }
}
