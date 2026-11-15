import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../../src/server/db';

const tmpDirs: string[] = [];

function tmpDbFile(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitti-test-'));
    tmpDirs.push(dir);
    return path.join(dir, 'splitti.db');
}

/** A copy of the migrations folder that ends after the first `count` migrations. */
function migrationsUpTo(count: number): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitti-migrations-'));
    tmpDirs.push(dir);
    const journal = JSON.parse(fs.readFileSync(path.resolve('drizzle/meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.slice(0, count);
    fs.mkdirSync(path.join(dir, 'meta'));
    fs.writeFileSync(path.join(dir, 'meta', '_journal.json'), JSON.stringify(journal));
    for (const entry of journal.entries as { tag: string }[]) {
        fs.copyFileSync(
            path.resolve('drizzle', `${entry.tag}.sql`),
            path.join(dir, `${entry.tag}.sql`),
        );
    }
    return dir;
}

afterEach(() => {
    for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('database migrations', () => {
    it('create the seven tables of the plan on an empty database', () => {
        const db = openDb(tmpDbFile(), path.resolve('drizzle'));
        const tables = db
            .all<{ name: string }>(
                sql`select name from sqlite_master where type = 'table' order by name`,
            )
            .map((row) => row.name)
            // SQLite's own tables and Drizzle's migration journal are not part of the data model.
            .filter((name) => !name.startsWith('sqlite_') && !name.startsWith('__'));
        expect(tables).toEqual([
            'changes',
            'groups',
            'items',
            'members',
            'payments',
            'receipts',
            'shares',
        ]);
    });

    it('can run again on an existing database without losing data', () => {
        const file = tmpDbFile();
        const first = openDb(file, path.resolve('drizzle'));
        first.run(
            sql`insert into groups (name, token, created_at) values ('WG', 'abc', '2026-11-12')`,
        );

        const second = openDb(file, path.resolve('drizzle'));
        const rows = second.all<{ name: string }>(sql`select name from groups`);
        expect(rows).toEqual([{ name: 'WG' }]);
    });

    it('turn the dark pink of the first palette into the rosa, and leave other colours alone', () => {
        const file = tmpDbFile();
        const before = openDb(file, migrationsUpTo(1));
        before.run(
            sql`insert into groups (id, name, token, created_at) values (1, 'WG', 'abc', '2026-11-12')`,
        );
        before.run(
            sql`insert into members (group_id, name, color, created_at) values
                (1, 'Rosi', '#be185d', '2026-11-12'),
                (1, 'Karl', '#b45309', '2026-11-12')`,
        );

        const after = openDb(file, path.resolve('drizzle'));
        const rows = after.all<{ name: string; color: string }>(
            sql`select name, color from members order by id`,
        );
        expect(rows).toEqual([
            { name: 'Rosi', color: '#ec4899' },
            { name: 'Karl', color: '#b45309' },
        ]);
    });

    it('add the group picture to existing groups, which start without one', () => {
        const file = tmpDbFile();
        const before = openDb(file, migrationsUpTo(2));
        before.run(
            sql`insert into groups (id, name, token, created_at) values (1, 'WG', 'abc', '2026-11-12')`,
        );

        const after = openDb(file, path.resolve('drizzle'));
        const rows = after.all<{ name: string; image_path: string | null }>(
            sql`select name, image_path from groups`,
        );
        expect(rows).toEqual([{ name: 'WG', image_path: null }]);
    });

    it('add the mark of the recognition to existing positions, which start without it', () => {
        const file = tmpDbFile();
        const before = openDb(file, migrationsUpTo(3));
        before.run(
            sql`insert into groups (id, name, token, created_at) values (1, 'WG', 'abc', '2026-11-12')`,
        );
        before.run(
            sql`insert into members (id, group_id, name, color, created_at) values
                (1, 1, 'Samu', '#1d4ed8', '2026-11-12')`,
        );
        before.run(
            sql`insert into receipts (id, group_id, paid_by, date, merchant, source, created_at) values
                (1, 1, 1, '2026-11-12', 'Kaufland', 'scan', '2026-11-12')`,
        );
        before.run(
            sql`insert into items (receipt_id, label, amount_cents, kind, position) values
                (1, 'Salami vegan', 100, 'item', 0)`,
        );

        const after = openDb(file, path.resolve('drizzle'));
        const rows = after.all<{ label: string; needs_review: number }>(
            sql`select label, needs_review from items`,
        );
        expect(rows).toEqual([{ label: 'Salami vegan', needs_review: 0 }]);
    });
});
