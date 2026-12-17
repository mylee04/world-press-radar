#!/usr/bin/env node
// Offline operator maintenance: hold state/run.lock and require both scheduled
// services idle. This command never fetches publishers or creates data backups.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, readdirSync, realpathSync, statSync, statfsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { urlStorageVersion } from '../dist/activity-url-storage.js';
import { migrateDenseUrlStorage } from '../dist/activity-dense-storage.js';

const args = process.argv.slice(2), allowed = new Set(['--db', '--apply', '--vacuum']);
for (let i = 0; i < args.length; i++) {
  if (!allowed.has(args[i]) || args.indexOf(args[i]) !== i) throw Error('Invalid migration option');
  if (args[i] === '--db') {
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error('Existing --db path required');
    i++;
  }
}
if (!args.includes('--db')) throw Error('Existing --db path required');
const apply = args.includes('--apply');
if (args.includes('--vacuum') && !apply) throw Error('--vacuum requires --apply');
const path = resolve(args[args.indexOf('--db') + 1]), input = lstatSync(path);
if (!input.isFile() || input.isSymbolicLink() || input.nlink !== 1 || input.size === 0 || realpathSync(path) !== path)
  throw Error('Existing regular nonempty unlinked-path ledger required');
const spool = `${path}.spool`;
if (apply && existsSync(spool) && readdirSync(spool).some(name => name.endsWith('.json')))
  throw Error('URL_MIGRATION_PENDING_SPOOL');
const gib = 1024 ** 3;
const free = () => { const value = statfsSync(dirname(path)); return value.bavail * value.bsize; };
const size = () => [path, `${path}-wal`].reduce((total, file) => total + (existsSync(file) ? statSync(file).size : 0), 0);
const space = reserve => {
  const required = 50 * gib + reserve;
  if (free() < required) throw Error(`URL_MIGRATION_SPACE_REQUIRED:${required}:${free()}`);
};
const db = new DatabaseSync(path, { readOnly: !apply });
let stage = 'inspection', committed = false;
try {
  db.exec('PRAGMA busy_timeout=5000');
  const version = urlStorageVersion(db);
  if (version !== 2 && version !== 3) throw Error('DENSE_MIGRATION_REQUIRES_V2_OR_V3');
  if (!apply) {
    console.log(JSON.stringify({ action: 'preview', storage_version: version, target_version: 3,
      db_plus_wal_bytes: size(), filesystem_free_bytes: free(), automatic_migration: false }));
  } else {
    db.exec('PRAGMA cache_size=-131072; PRAGMA temp_store=FILE; PRAGMA synchronous=FULL');
    const checkpoint = () => {
      const result = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if (Number(result.busy) !== 0) throw Error('URL_MIGRATION_CHECKPOINT_BUSY');
    };
    if (db.prepare('SELECT 1 FROM writer_lock LIMIT 1').get()) throw Error('URL_MIGRATION_WRITER_ACTIVE');
    space(3 * size() + gib);
    checkpoint();
    const before = statSync(path).size;
    stage = 'atomic-conversion';
    console.error(JSON.stringify({ url_storage_phase: stage, at: new Date().toISOString() }));
    const migration = migrateDenseUrlStorage(db);
    committed = true;
    stage = 'checkpoint'; checkpoint();
    const pageSize = Number(db.prepare('PRAGMA page_size').get().page_size);
    const occupied = (Number(db.prepare('PRAGMA page_count').get().page_count)
      - Number(db.prepare('PRAGMA freelist_count').get().freelist_count)) * pageSize;
    if (args.includes('--vacuum')) {
      // Removed v2 pages still count toward the physical file until VACUUM.
      // Budget the live pages and rewrite/WAL allowance instead of doubling
      // that temporarily inflated file size.
      stage = 'compaction'; space(2 * occupied + gib);
      console.error(JSON.stringify({ url_storage_phase: stage, occupied_bytes: occupied, at: new Date().toISOString() }));
      db.exec('VACUUM'); checkpoint();
    }
    console.log(JSON.stringify({ action: 'applied', ...migration, compacted: args.includes('--vacuum'),
      before_bytes: before, after_bytes: statSync(path).size, filesystem_free_bytes: free(),
      data_backups_created: 0, history_or_baselines_expired: false, publisher_requests: 0 }));
  }
} catch (error) {
  console.error(JSON.stringify({ migration_failed_at: stage, conversion_committed: committed, error: error.message }));
  process.exitCode = 1;
} finally { db.close(); }
