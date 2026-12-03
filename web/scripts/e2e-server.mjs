// Starts the Rust server for the browser tests: a fresh data folder under
// web/.tmp/, migrations first, then the server on the test port.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(web, '..');
const port = process.env.E2E_PORT ?? '4317';
const dataDir = resolve(web, '.tmp', `e2e-${port}`);

const candidates = [
    process.env.SPLITTI_BIN,
    resolve(root, 'target/release/splitti'),
    resolve(root, 'target/debug/splitti'),
].filter(Boolean);
const binary = candidates.find((path) => existsSync(path));
if (!binary) {
    console.error('No server binary found. Run `cargo build --release` first.');
    process.exit(1);
}
if (!existsSync(resolve(root, 'public/index.html'))) {
    console.error('The app is not built. Run `npm run build` in web/ first.');
    process.exit(1);
}

rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });

const env = {
    ...process.env,
    APP_NAME: 'Splitti',
    APP_ENV: 'production',
    APP_DEBUG: 'false',
    APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
    APP_BASE_PATH: root,
    SERVER_HOST: '127.0.0.1',
    SERVER_PORT: port,
    DATA_DIR: dataDir,
    DB_CONNECTION: 'sqlite',
    // One connection: SQLite has one writer, and requests take their turn instead of failing as "locked".
    DB_MAX_CONNECTIONS: '1',
    DATABASE_URL: `sqlite://${dataDir}/splitti.sqlite?mode=rwc&journal_mode=wal&synchronous=normal`,
    QUEUE_CONNECTION: 'database',
    CACHE_STORE: 'database',
    LOG_CHANNEL: 'stderr',
    TESSDATA_DIR: resolve(root, 'tessdata'),
};

const migrated = spawnSync(binary, ['migrate', '--force'], { env, cwd: root, stdio: 'inherit' });
if (migrated.status !== 0) process.exit(migrated.status ?? 1);

const server = spawn(binary, [], { env, cwd: root, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.kill(signal));
}
server.on('exit', (code) => process.exit(code ?? 0));
