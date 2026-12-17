import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COMPACT_URL_SCHEMA } from '../dist/activity-url-storage.js';
import { COMMON_ACTIVITY_SCHEMA } from '../dist/activity-ledger.js';
import { DENSE_URL_SCHEMA, validateDenseUrlStorage, createDenseUrlWriter, migrateDenseUrlStorage } from '../dist/activity-dense-storage.js';

const at = '2026-10-13T00:00:00.000Z', later = '2026-10-14T00:00:00.000Z';
const source = `src_${'a'.repeat(24)}`, endpoint = `ep_${'b'.repeat(24)}`;
const tables = ['urls', 'scope_urls', 'endpoint_urls', 'binding_urls'];
const sort = rows => rows.map(row => ({ ...row })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

function fixture(t, dense = false) {
  const directory = mkdtempSync(join(tmpdir(), 'wns-dense-storage-'));
  const path = join(directory, 'activity.sqlite');
  const db = new DatabaseSync(path);
  db.exec(COMMON_ACTIVITY_SCHEMA + (dense ? DENSE_URL_SCHEMA : COMPACT_URL_SCHEMA));
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  return { db, path };
}

function logical(db, dense = false) {
  if (!dense) return Object.fromEntries(tables.map(table => [table, sort(db.prepare(`SELECT * FROM ${table}`).all())]));
  const fields = {
    urls: ['id', 'url', 'normalization_version', 'kind', 'first_seen', 'last_seen'],
    scope_urls: ['scope_kind', 'scope_id', 'url_id', 'first_seen', 'last_seen', 'baseline', 'kind'],
    endpoint_urls: ['endpoint_id', 'url_id', 'first_seen', 'last_seen'],
    binding_urls: ['source_id', 'endpoint_id', 'country', 'url_id', 'first_seen', 'last_seen'],
  };
  return Object.fromEntries(tables.map(table => {
    const encoded = fields[table].filter(field => !['id', 'url', 'url_id', 'baseline'].includes(field));
    const selected = fields[table].map(field => encoded.includes(field) ? `d${encoded.indexOf(field)}.value AS ${field}` : `r.${field}`).join(',');
    const joins = encoded.map((field, i) => `JOIN url_values d${i} ON d${i}.id=r.${field}_id`).join(' ');
    return [table, sort(db.prepare(`SELECT ${selected} FROM ${table} r ${joins}`).all())];
  }));
}

function schema(db) {
  return db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name').all().map(row => ({ ...row }));
}

function seed(db) {
  db.prepare('INSERT INTO urls VALUES(?,?,?,?,?,?)').run(41, 'https://publisher.invalid/News/Caf%C3%A9?ArticleID=17&edition=US', ' opaque normalization\n한글 ', 'candidate', '2026-10-13T00:00:00Z', '2099-01-01T00:00:00Z');
  db.prepare('INSERT INTO urls VALUES(?,?,?,?,?,?)').run(901, 'https://publisher.invalid/news/?ArticleID=18', 'article-url-v1', 'uncertain', at, later);
  db.prepare('INSERT INTO scope_urls VALUES(?,?,?,?,?,?,?)').run('source', source, 41, at, '2099-01-01T00:00:00Z', 1, 'uncertain');
  db.prepare('INSERT INTO scope_urls VALUES(?,?,?,?,?,?,?)').run('country', 'US', 41, at, later, 0, 'candidate');
  db.prepare('INSERT INTO endpoint_urls VALUES(?,?,?,?)').run(endpoint, 41, at, '2099-01-01T00:00:00Z');
  db.prepare('INSERT INTO binding_urls VALUES(?,?,?,?,?,?)').run(source, endpoint, 'US', 41, at, '2099-01-01T00:00:00Z');
  db.prepare('INSERT INTO metadata VALUES(?,?)').run('opaque', ' \nexact whitespace: café\t ');
  db.prepare('INSERT INTO bindings(source_id,endpoint_id,country,baseline_at) VALUES(?,?,?,?)').run(source, endpoint, 'US', at);
  db.prepare('INSERT INTO collections VALUES(?,?,?,?,?,?,?)').run('old-check', endpoint, at, 'working_nonempty', 'rss', null, '\n {"source_new":{"x":0},"opaque":"keep"} \n');
}

test('format 3 preserves every logical field and stable URL id, then reopens and migrates idempotently', t => {
  const { db, path } = fixture(t); seed(db);
  const before = logical(db), untouched = Object.fromEntries(['metadata', 'collections', 'bindings'].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
  assert.deepEqual(migrateDenseUrlStorage(db), { from: 2, to: 3, migrated: true, rows: { urls: 2, scope_urls: 2, endpoint_urls: 1, binding_urls: 1 } });
  assert.equal(validateDenseUrlStorage(db), true);
  assert.deepEqual(logical(db, true), before);
  for (const table of Object.keys(untouched)) assert.deepEqual(db.prepare(`SELECT * FROM ${table}`).all(), untouched[table]);
  for (const row of db.prepare('SELECT url,url_hash FROM urls').all()) assert.deepEqual(Buffer.from(row.url_hash), createHash('sha256').update(row.url).digest());
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const reopen = new DatabaseSync(path);
  try {
    assert.equal(validateDenseUrlStorage(reopen), true);
    assert.deepEqual(logical(reopen, true), before);
    assert.deepEqual(migrateDenseUrlStorage(reopen), { from: 3, to: 3, migrated: false, rows: { urls: 2, scope_urls: 2, endpoint_urls: 1, binding_urls: 1 } });
  } finally { reopen.close(); }
});

test('writer uses TEXT ordering, preserves first-seen fields and does not merge binding countries or scope kinds', t => {
  const { db } = fixture(t); seed(db); migrateDenseUrlStorage(db);
  const before = logical(db, true);
  db.exec('BEGIN IMMEDIATE');
  const writer = createDenseUrlWriter(db);
  const id = writer.upsertUrl(before.urls.find(row => row.id === 41).url, 'new-normalization', 'new-kind', '2027-01-01T00:00:00.000Z');
  assert.equal(id, 41);
  writer.endpoint(endpoint, id, '2027-01-01T00:00:00.000Z');
  writer.binding(source, endpoint, 'CA', id, '2027-01-01T00:00:00.000Z');
  assert.equal(writer.scopeExists('source', source, id), true);
  assert.equal(writer.scopeExists('source', 'new-source', id), false);
  writer.scope('source', source, id, '2027-01-01T00:00:00.000Z', 0, 'candidate');
  db.exec('COMMIT');
  assert.deepEqual(logical(db, true), before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM binding_urls').get().n, 1);
});

test('nonunique hash collisions preserve distinct full URLs and exact repeated membership', t => {
  const { db } = fixture(t, true);
  db.exec('BEGIN IMMEDIATE');
  const writer = createDenseUrlWriter(db, { hash: () => Buffer.alloc(32, 7) });
  const a = writer.upsertUrl('https://publisher.invalid/news?id=A', 'article-url-v1', 'candidate', at);
  const b = writer.upsertUrl('https://publisher.invalid/news?id=a', 'article-url-v1', 'candidate', at);
  assert.notEqual(a, b);
  assert.equal(writer.upsertUrl('https://publisher.invalid/news?id=A', 'ignored', 'uncertain', later), a);
  for (const id of [a, b]) {
    assert.equal(writer.scopeExists('country', 'US', id), false);
    writer.scope('country', 'US', id, at, 0, 'candidate');
    writer.scope('source', source, id, at, 1, 'candidate');
    assert.equal(writer.scopeExists('country', 'US', id), true);
  }
  db.exec('COMMIT');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM urls').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scope_urls').get().n, 4);
  const before = logical(db, true);
  db.exec('BEGIN IMMEDIATE');
  createDenseUrlWriter(db, { hash: () => Buffer.alloc(32, 7) }).upsertUrl('https://publisher.invalid/news?id=A', 'ignored', 'ignored', at);
  db.exec('COMMIT');
  assert.deepEqual(logical(db, true), before);
});

test('migration rejects a lease, custom schema and staging without changing original rows or schema', t => {
  for (const mode of ['lease', 'index', 'trigger', 'staging']) {
    const { db } = fixture(t); seed(db);
    if (mode === 'lease') db.prepare('INSERT INTO writer_lock VALUES(1,?,?)').run('active', '2099-01-01T00:00:00Z');
    if (mode === 'index') db.exec('CREATE INDEX custom_endpoint ON endpoint_urls(last_seen)');
    if (mode === 'trigger') db.exec("CREATE TRIGGER custom_url AFTER INSERT ON urls BEGIN UPDATE metadata SET value='changed'; END");
    if (mode === 'staging') db.exec('CREATE TABLE dense_stage_urls(opaque TEXT); INSERT INTO dense_stage_urls VALUES(\'preserved\')');
    const before = logical(db), beforeSchema = schema(db), metadata = db.prepare('SELECT * FROM metadata').all();
    assert.throws(() => migrateDenseUrlStorage(db), /DENSE_MIGRATION_/);
    assert.deepEqual(logical(db), before);
    assert.deepEqual(schema(db), beforeSchema);
    assert.deepEqual(db.prepare('SELECT * FROM metadata').all(), metadata);
  }
});

test('a missing URL parent rolls back dictionary creation and all copied data', t => {
  const { db } = fixture(t); seed(db);
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare('INSERT INTO endpoint_urls VALUES(?,?,?,?)').run('orphan', 100000, at, at);
  db.exec('PRAGMA foreign_keys=ON');
  const before = logical(db), beforeSchema = schema(db);
  assert.throws(() => migrateDenseUrlStorage(db), /DENSE_MIGRATION_ROW_MISMATCH:endpoint_urls/);
  assert.deepEqual(logical(db), before);
  assert.deepEqual(schema(db), beforeSchema);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='url_values'").get(), undefined);
});

function appendLegacy(db, start, count) {
  const url = db.prepare('INSERT INTO urls VALUES(?,?,?,?,?,?)');
  const scope = db.prepare('INSERT INTO scope_urls VALUES(?,?,?,?,?,?,?)');
  const endpointRow = db.prepare('INSERT INTO endpoint_urls VALUES(?,?,?,?)');
  const binding = db.prepare('INSERT INTO binding_urls VALUES(?,?,?,?,?,?)');
  db.exec('BEGIN IMMEDIATE');
  for (let i = start; i < start + count; i++) {
    const value = `https://publisher.invalid/international/news/2026/10/13/article-${i}?edition=global&story=${i}`;
    const time = new Date(Date.parse(at) + i % 80 * 60000).toISOString();
    url.run(i + 1, value, 'article-url-v1', 'candidate', time, time);
    scope.run('country', 'US', i + 1, time, time, 0, 'candidate');
    scope.run('source', source, i + 1, time, time, 1, 'candidate');
    endpointRow.run(endpoint, i + 1, time, time);
    binding.run(source, endpoint, 'US', i + 1, time, time);
  }
  db.exec('COMMIT');
}

function compactSize(db, path) {
  db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
  return statSync(path).size;
}

test('exact histories occupy less disk and subsequent equal URL growth uses fewer bytes', t => {
  const old = fixture(t), dense = fixture(t);
  appendLegacy(old.db, 0, 2000); appendLegacy(dense.db, 0, 2000);
  const oldBefore = compactSize(old.db, old.path);
  migrateDenseUrlStorage(dense.db);
  const denseBefore = compactSize(dense.db, dense.path);
  assert.deepEqual(logical(dense.db, true), logical(old.db));
  assert.ok(denseBefore < oldBefore * 0.8, 'The bounded representative fixture should lose repeated identifier/date bytes');
  appendLegacy(old.db, 2000, 2000);
  dense.db.exec('BEGIN IMMEDIATE');
  const writer = createDenseUrlWriter(dense.db);
  for (let i = 2000; i < 4000; i++) {
    const value = `https://publisher.invalid/international/news/2026/10/13/article-${i}?edition=global&story=${i}`;
    const time = new Date(Date.parse(at) + i % 80 * 60000).toISOString();
    const id = writer.upsertUrl(value, 'article-url-v1', 'candidate', time);
    writer.scope('country', 'US', id, time, 0, 'candidate');
    writer.scope('source', source, id, time, 1, 'candidate');
    writer.endpoint(endpoint, id, time); writer.binding(source, endpoint, 'US', id, time);
  }
  dense.db.exec('COMMIT');
  const oldAfter = compactSize(old.db, old.path), denseAfter = compactSize(dense.db, dense.path);
  assert.deepEqual(logical(dense.db, true), logical(old.db));
  assert.ok(denseAfter - denseBefore < oldAfter - oldBefore, 'Equal exact URL histories should have smaller physical growth after compaction');
});
