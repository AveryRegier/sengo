import { afterAll, afterEach } from 'vitest';
import { installTestLogger } from './test-logger';

const takeErrors = installTestLogger(process.env.SENGO_TEST_LOGS === '1');

function failOnProgrammingErrors() {
  const errors = takeErrors();
  if (errors.length) {
    throw new Error(`Logger recorded programming errors:\n${errors.join('\n\n')}`);
  }
}

afterEach(failOnProgrammingErrors);
afterAll(failOnProgrammingErrors);
