import fs from 'node:fs';
import path from 'node:path';

/** A real export file of Spliit, see tests/fixtures/spliit/README.md. */
export const SPLIIT_EXPORT_FILE = path.resolve('tests/fixtures/spliit/wg-sonnenallee.json');

/** The export as parsed JSON; a fresh copy on every call. */
// biome-ignore lint/suspicious/noExplicitAny: the tests reach into the file as Spliit wrote it
export function spliitExport(): any {
    return JSON.parse(fs.readFileSync(SPLIIT_EXPORT_FILE, 'utf8'));
}

/** What Spliit itself shows for that group: ids of the participants and their balances. */
export const SPLIIT_BALANCES: {
    participants: Record<string, string>;
    balanceCents: Record<string, number>;
} = JSON.parse(
    fs.readFileSync(
        path.resolve('tests/fixtures/spliit/wg-sonnenallee.spliit-balances.json'),
        'utf8',
    ),
);
