import type { SengoShell } from '../index.js';

export type ExplainVerbosity =
  | 'queryPlanner'
  | 'executionStats'
  | 'allPlansExecution';

export const EXPLAIN_VERBOSITIES: ExplainVerbosity[] = [
  'queryPlanner',
  'executionStats',
  'allPlansExecution',
];

const explainOptionsPosition: Record<string, number> = {
  countDocuments: 1,
  deleteMany: 1,
  deleteOne: 1,
  find: 1,
  findOne: 1,
  findOneAndDelete: 1,
  findOneAndReplace: 2,
  findOneAndUpdate: 2,
  insertMany: 1,
  insertOne: 1,
  replaceOne: 2,
  updateMany: 2,
  updateOne: 2,
};

function isExplainVerbosity(value: string | undefined): value is ExplainVerbosity {
  return EXPLAIN_VERBOSITIES.includes(value as ExplainVerbosity);
}

export class ExplainCommand {
  name = 'explain';
  description = 'Run a collection command and print explain output.';
  usage = `explain [${EXPLAIN_VERBOSITIES.join('|')}] <command> [arguments]`;
  details = [
    'Explain verbosity (defaults to executionStats):',
    '  queryPlanner       Show the selected plan.',
    '  executionStats     Show the plan and execution statistics.',
    '  allPlansExecution  Show execution statistics and rejected plans.',
  ];

  async run(args: string[], shell: SengoShell) {
    const verbosity = isExplainVerbosity(args[0]) ? args[0] : 'executionStats';
    const commandArgs = isExplainVerbosity(args[0]) ? args.slice(1) : args;
    const command = commandArgs[0];

    if (!command) {
      console.log(`Usage: ${this.usage}`);
      return;
    }

    const optionsPosition = explainOptionsPosition[command];
    if (optionsPosition === undefined) {
      console.log(`Explain is not supported for command: ${command}`);
      return;
    }

    await shell.defaultCommand.run(commandArgs, shell, {
      optionsPosition,
      options: { explain: verbosity },
    });
  }
}
