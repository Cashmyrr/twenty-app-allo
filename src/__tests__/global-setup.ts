import { spawn } from 'child_process';
import { createRequire } from 'module';
import * as path from 'path';

const APP_PATH = process.cwd();

// The tests uninstall the app before and after they run, which deletes every
// Allo Call record on that server. They only run when the caller states the
// server is disposable, and the CLI targets it only through TWENTY_API_URL and
// TWENTY_API_KEY, never through the remotes saved in ~/.twenty.
function validateEnv(): { apiUrl: string; apiKey: string } {
  if (process.env.TWENTY_TEST_DISPOSABLE !== 'true') {
    throw new Error(
      'Integration tests uninstall the app, which deletes its data. ' +
        'Run them only against a disposable Twenty server, with TWENTY_TEST_DISPOSABLE=true.',
    );
  }

  if (process.env.TWENTY_REMOTE) {
    throw new Error(
      'TWENTY_REMOTE is set: unset it so the CLI targets TWENTY_API_URL, not a saved remote.',
    );
  }

  const apiUrl = process.env.TWENTY_API_URL;
  const apiKey = process.env.TWENTY_API_KEY;

  if (!apiUrl || !apiKey) {
    throw new Error(
      'TWENTY_API_URL and TWENTY_API_KEY must be set.\n' +
        'Start a local server: yarn twenty local start\n' +
        'Or set them in vitest env config.',
    );
  }

  return { apiUrl, apiKey };
}

async function checkServer(apiUrl: string) {
  let response: Response;

  try {
    response = await fetch(`${apiUrl}/healthz`);
  } catch {
    throw new Error(
      `Twenty server is not reachable at ${apiUrl}. ` +
        'Make sure the server is running before executing integration tests.',
    );
  }

  if (!response.ok) {
    throw new Error(`Server at ${apiUrl} returned ${response.status}`);
  }
}

type CliResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string } };

// Runs the CLI pinned in this project's devDependencies, not a global one.
function runTwenty(args: string[]): Promise<CliResult> {
  const require = createRequire(import.meta.url);
  const cli = path.join(
    path.dirname(require.resolve('twenty/package.json')),
    'dist/cli.cjs',
  );

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [cli, ...args, '--path', APP_PATH, '--json', '--no-input'],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let stdout = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      try {
        resolve(JSON.parse(stdout) as CliResult);
      } catch {
        reject(
          new Error(
            `twenty ${args.join(' ')} exited with code ${exitCode} without a JSON result`,
          ),
        );
      }
    });
  });
}

async function uninstall() {
  const result = await runTwenty(['app', 'uninstall', '--yes']);

  if (!result.ok && result.error.code !== 'APP_NOT_INSTALLED') {
    throw new Error(
      `App uninstall failed: ${result.error.code} ${result.error.message}`,
    );
  }
}

export async function setup() {
  const { apiUrl } = validateEnv();

  await checkServer(apiUrl);
  await uninstall();

  const result = await runTwenty(['app', 'apply', '--create', '--yes']);

  if (!result.ok) {
    throw new Error(
      `App apply failed: ${result.error.code} ${result.error.message}`,
    );
  }
}

export async function teardown() {
  await uninstall().catch((error: Error) => {
    console.warn(error.message);
  });
}
