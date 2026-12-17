import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// Exact strings live once in the dictionary. URL equality still compares the
// complete original URL after a nonunique hash lookup, including collisions.
export const DENSE_URL_SCHEMA = `
CREATE TABLE IF NOT EXISTS url_values(id INTEGER PRIMARY KEY,value TEXT NOT NULL UNIQUE CHECK(typeof(value)='text'));
CREATE TABLE IF NOT EXISTS urls(id INTEGER PRIMARY KEY,url TEXT NOT NULL,url_hash BLOB NOT NULL CHECK(length(url_hash)=32 AND typeof(url_hash)='blob'),normalization_version_id INTEGER NOT NULL REFERENCES url_values(id),kind_id INTEGER NOT NULL REFERENCES url_values(id),first_seen_id INTEGER NOT NULL REFERENCES url_values(id),last_seen_id INTEGER NOT NULL REFERENCES url_values(id));
CREATE INDEX IF NOT EXISTS url_exact_lookup ON urls(url_hash);
CREATE TABLE IF NOT EXISTS scope_urls(scope_kind_id INTEGER NOT NULL REFERENCES url_values(id),scope_id_id INTEGER NOT NULL REFERENCES url_values(id),url_id INTEGER NOT NULL REFERENCES urls(id),first_seen_id INTEGER NOT NULL REFERENCES url_values(id),last_seen_id INTEGER NOT NULL REFERENCES url_values(id),baseline INTEGER NOT NULL,kind_id INTEGER NOT NULL REFERENCES url_values(id),PRIMARY KEY(scope_kind_id,scope_id_id,url_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS scope_discovery ON scope_urls(scope_kind_id,scope_id_id,baseline,kind_id,first_seen_id);
CREATE TABLE IF NOT EXISTS endpoint_urls(endpoint_id_id INTEGER NOT NULL REFERENCES url_values(id),url_id INTEGER NOT NULL REFERENCES urls(id),first_seen_id INTEGER NOT NULL REFERENCES url_values(id),last_seen_id INTEGER NOT NULL REFERENCES url_values(id),PRIMARY KEY(endpoint_id_id,url_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS binding_urls(source_id_id INTEGER NOT NULL REFERENCES url_values(id),endpoint_id_id INTEGER NOT NULL REFERENCES url_values(id),country_id INTEGER NOT NULL REFERENCES url_values(id),url_id INTEGER NOT NULL REFERENCES urls(id),first_seen_id INTEGER NOT NULL REFERENCES url_values(id),last_seen_id INTEGER NOT NULL REFERENCES url_values(id),PRIMARY KEY(source_id_id,endpoint_id_id,url_id)) WITHOUT ROWID;
`;

const TABLES = ['urls', 'scope_urls', 'endpoint_urls', 'binding_urls'] as const;
type UrlTable = typeof TABLES[number];
type RowCounts = Record<UrlTable, number>;
const TEXT_FIELDS: Record<UrlTable, string[]> = {
  urls: ['normalization_version', 'kind', 'first_seen', 'last_seen'],
  scope_urls: ['scope_kind', 'scope_id', 'first_seen', 'last_seen', 'kind'],
  endpoint_urls: ['endpoint_id', 'first_seen', 'last_seen'],
  binding_urls: ['source_id', 'endpoint_id', 'country', 'first_seen', 'last_seen'],
};
const V2_COLUMNS: Record<UrlTable, string[]> = {
  urls: ['id', 'url', 'normalization_version', 'kind', 'first_seen', 'last_seen'],
  scope_urls: ['scope_kind', 'scope_id', 'url_id', 'first_seen', 'last_seen', 'baseline', 'kind'],
  endpoint_urls: ['endpoint_id', 'url_id', 'first_seen', 'last_seen'],
  binding_urls: ['source_id', 'endpoint_id', 'country', 'url_id', 'first_seen', 'last_seen'],
};
const V3_COLUMNS: Record<UrlTable, string[]> = Object.fromEntries(TABLES.map(table => [table,
  V2_COLUMNS[table].flatMap(field => field === 'url' ? ['url', 'url_hash'] : [TEXT_FIELDS[table].includes(field) ? `${field}_id` : field])])) as Record<UrlTable, string[]>;
const KEYS: Record<UrlTable, string[]> = {
  urls: ['id'], scope_urls: ['scope_kind', 'scope_id', 'url_id'],
  endpoint_urls: ['endpoint_id', 'url_id'], binding_urls: ['source_id', 'endpoint_id', 'url_id'],
};
const HASH_FUNCTION = 'wns_dense_url_sha256';
const hashUrl = (url: string): Uint8Array => createHash('sha256').update(url).digest();

function tableDefinition(db: DatabaseSync, name: string) {
  const row = db.prepare('SELECT type,sql FROM sqlite_schema WHERE name=?').get(name);
  if (row?.type !== 'table') throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  return String(row.sql);
}

function validateColumns(db: DatabaseSync, table: UrlTable, dense: boolean) {
  const sql = tableDefinition(db, table);
  if (/\bCOLLATE\b/i.test(sql)) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  const rows = db.prepare(`PRAGMA table_xinfo(${table})`).all();
  const expected = dense ? V3_COLUMNS[table] : V2_COLUMNS[table];
  if (JSON.stringify(rows.map(row => row.name)) !== JSON.stringify(expected)) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  const keys = KEYS[table].map(field => dense && TEXT_FIELDS[table].includes(field) ? `${field}_id` : field);
  for (const row of rows) {
    const name = String(row.name), numeric = name === 'id' || name === 'url_id' || name === 'baseline' || dense && name.endsWith('_id');
    const type = name === 'url_hash' ? 'BLOB' : numeric ? 'INTEGER' : 'TEXT';
    if (String(row.type).toUpperCase() !== type || Number(row.pk) !== keys.indexOf(name) + 1
      || Number(row.hidden) !== 0 || Number(row.notnull) !== (name === 'id' ? 0 : 1)) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  }
  if (table !== 'urls' && !/\bWITHOUT\s+ROWID\b/i.test(sql)) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  const expectedReferences = expected.filter(field => field === 'url_id' || dense && field.endsWith('_id'))
    .map(field => `${field}:${field === 'url_id' ? 'urls' : 'url_values'}:id`).sort();
  const actualReferences = db.prepare(`PRAGMA foreign_key_list(${table})`).all()
    .map(row => `${row.from}:${row.table}:${row.to}`).sort();
  if (JSON.stringify(expectedReferences) !== JSON.stringify(actualReferences)) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
}

function assertIndex(db: DatabaseSync, table: string, name: string, columns: string[], unique = false) {
  const row = db.prepare(`PRAGMA index_list(${table})`).all().find(value => value.name === name);
  if (!row || Number(row.unique) !== +unique || Number(row.partial) !== 0
    || JSON.stringify(db.prepare(`PRAGMA index_info(${name})`).all().map(value => value.name)) !== JSON.stringify(columns)
    || db.prepare(`PRAGMA index_xinfo(${name})`).all().some(value => Number(value.key) === 1 && (value.coll !== 'BINARY' || Number(value.desc) !== 0))) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
}

function indexFamily(db: DatabaseSync, table: string, expected: { origin: string; columns: string[]; unique: boolean; name?: string }[]) {
  const indexes = db.prepare(`PRAGMA index_list(${table})`).all();
  if (indexes.length !== expected.length || expected.some(wanted => !indexes.some(index => {
    const quoted = String(index.name).replace(/"/g, '""');
    return index.origin === wanted.origin && Number(index.unique) === +wanted.unique && Number(index.partial) === 0
      && (!wanted.name || wanted.name === index.name)
      && JSON.stringify(db.prepare(`PRAGMA index_info("${quoted}")`).all().map(row => row.name)) === JSON.stringify(wanted.columns)
      && !db.prepare(`PRAGMA index_xinfo("${quoted}")`).all().some(row => Number(row.key) === 1 && (row.coll !== 'BINARY' || Number(row.desc) !== 0));
  }))) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
}

export function validateDenseUrlStorage(db: DatabaseSync): true {
  const dictionarySql = tableDefinition(db, 'url_values');
  const dictionary = db.prepare('PRAGMA table_xinfo(url_values)').all();
  if (dictionary.length !== 2 || dictionary.some((row, i) => row.name !== ['id', 'value'][i]
    || String(row.type).toUpperCase() !== ['INTEGER', 'TEXT'][i] || Number(row.pk) !== (i === 0 ? 1 : 0)
    || Number(row.notnull) !== i || Number(row.hidden) !== 0)
    || /\bCOLLATE\b/i.test(dictionarySql) || !dictionarySql.replace(/\s+/g, '').includes("CHECK(typeof(value)='text')")) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  const indexes = db.prepare('PRAGMA index_list(url_values)').all();
  if (!indexes.some(index => Number(index.unique) === 1 && Number(index.partial) === 0
    && JSON.stringify(db.prepare(`PRAGMA index_info("${String(index.name).replace(/"/g, '""')}")`).all().map(row => row.name)) === '["value"]')) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  for (const table of TABLES) validateColumns(db, table, true);
  if (!tableDefinition(db, 'urls').replace(/\s+/g, '').includes("CHECK(length(url_hash)=32ANDtypeof(url_hash)='blob')")) throw Error('UNKNOWN_DENSE_URL_STORAGE_SCHEMA');
  assertIndex(db, 'urls', 'url_exact_lookup', ['url_hash']);
  assertIndex(db, 'scope_urls', 'scope_discovery', ['scope_kind_id', 'scope_id_id', 'baseline', 'kind_id', 'first_seen_id']);
  indexFamily(db, 'url_values', [{ origin: 'u', columns: ['value'], unique: true }]);
  indexFamily(db, 'urls', [{ origin: 'c', name: 'url_exact_lookup', columns: ['url_hash'], unique: false }]);
  for (const table of TABLES.slice(1)) indexFamily(db, table, [
    { origin: 'pk', columns: KEYS[table].map(field => TEXT_FIELDS[table].includes(field) ? `${field}_id` : field), unique: true },
    ...(table === 'scope_urls' ? [{ origin: 'c', name: 'scope_discovery', columns: ['scope_kind_id', 'scope_id_id', 'baseline', 'kind_id', 'first_seen_id'], unique: false }] : []),
  ]);
  return true;
}

function latest(table: string) {
  return `CASE WHEN (SELECT value FROM url_values WHERE id=excluded.last_seen_id)>(SELECT value FROM url_values WHERE id=${table}.last_seen_id) THEN excluded.last_seen_id ELSE ${table}.last_seen_id END`;
}

// Create inside the caller's existing BEGIN IMMEDIATE collection transaction.
// There is no global URL cache, approximate membership or hash-only equality.
export function createDenseUrlWriter(db: DatabaseSync, options: { hash?: (url: string) => Uint8Array } = {}) {
  const cache = new Map<string, number>();
  const insertValue = db.prepare('INSERT INTO url_values(value) VALUES(?) ON CONFLICT(value) DO NOTHING');
  const findValue = db.prepare('SELECT id FROM url_values WHERE value=?');
  const intern = (value: string): number => {
    if (typeof value !== 'string') throw Error('INVALID_DENSE_URL_VALUE');
    let id = cache.get(value);
    if (id === undefined) {
      insertValue.run(value); id = Number(findValue.get(value)!.id);
      if (cache.size >= 4096) cache.clear();
      cache.set(value, id);
    }
    return id;
  };
  const findUrl = db.prepare('SELECT id FROM urls WHERE url_hash=? AND url=?');
  const insertUrl = db.prepare('INSERT INTO urls(url,url_hash,normalization_version_id,kind_id,first_seen_id,last_seen_id) VALUES(?,?,?,?,?,?) RETURNING id');
  const updateUrl = db.prepare(`UPDATE urls SET last_seen_id=CASE WHEN (SELECT value FROM url_values WHERE id=?)>(SELECT value FROM url_values WHERE id=urls.last_seen_id) THEN ? ELSE last_seen_id END WHERE id=?`);
  const endpoint = db.prepare(`INSERT INTO endpoint_urls VALUES(?,?,?,?) ON CONFLICT(endpoint_id_id,url_id) DO UPDATE SET last_seen_id=${latest('endpoint_urls')}`);
  const binding = db.prepare(`INSERT INTO binding_urls VALUES(?,?,?,?,?,?) ON CONFLICT(source_id_id,endpoint_id_id,url_id) DO UPDATE SET last_seen_id=${latest('binding_urls')}`);
  const scope = db.prepare(`INSERT INTO scope_urls VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope_kind_id,scope_id_id,url_id) DO UPDATE SET last_seen_id=${latest('scope_urls')}`);
  const scopeExists = db.prepare('SELECT 1 FROM scope_urls WHERE scope_kind_id=? AND scope_id_id=? AND url_id=?');
  return {
    upsertUrl(url: string, normalization: string, kind: string, at: string): number {
      const digest = (options.hash ?? hashUrl)(url);
      if (!(digest instanceof Uint8Array) || digest.byteLength !== 32) throw Error('INVALID_DENSE_URL_HASH');
      const atId = intern(at), existing = findUrl.get(digest, url);
      if (existing) { const id = Number(existing.id); updateUrl.run(atId, atId, id); return id; }
      return Number(insertUrl.get(url, digest, intern(normalization), intern(kind), atId, atId)!.id);
    },
    endpoint(endpointId: string, urlId: number, at: string) {
      const time = intern(at); endpoint.run(intern(endpointId), urlId, time, time);
    },
    binding(sourceId: string, endpointId: string, country: string, urlId: number, at: string) {
      const time = intern(at); binding.run(intern(sourceId), intern(endpointId), intern(country), urlId, time, time);
    },
    scopeExists(kind: string, id: string, urlId: number): boolean {
      return !!scopeExists.get(intern(kind), intern(id), urlId);
    },
    scope(kind: string, id: string, urlId: number, at: string, baseline: number, articleKind: string) {
      const time = intern(at); scope.run(intern(kind), intern(id), urlId, time, time, baseline, intern(articleKind));
    },
  };
}

function counts(db: DatabaseSync, prefix = ''): RowCounts {
  return Object.fromEntries(TABLES.map(table => [table, Number(db.prepare(`SELECT COUNT(*) n FROM ${prefix}${table}`).get()!.n)])) as RowCounts;
}

function refuseCustomSchema(db: DatabaseSync) {
  for (const table of TABLES) {
    const extras = db.prepare("SELECT name,type,sql FROM sqlite_schema WHERE tbl_name=? AND (type='trigger' OR (type='index' AND sql IS NOT NULL))").all(table);
    if (extras.some(row => row.type !== 'index' || row.name !== 'scope_discovery')) throw Error('DENSE_MIGRATION_CUSTOM_SCHEMA');
  }
  for (const row of db.prepare("SELECT name,type,sql FROM sqlite_schema WHERE sql IS NOT NULL AND type IN ('view','trigger')").all()) {
    if (/\b(?:urls|scope_urls|endpoint_urls|binding_urls)\b/i.test(String(row.sql))) throw Error('DENSE_MIGRATION_CUSTOM_SCHEMA');
  }
  for (const row of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (TABLES.includes(row.name as UrlTable)) continue;
    const name = String(row.name).replace(/"/g, '""');
    if (db.prepare(`PRAGMA foreign_key_list("${name}")`).all().some(fk => TABLES.includes(fk.table as UrlTable))) throw Error('DENSE_MIGRATION_CUSTOM_SCHEMA');
  }
}

export type DenseUrlMigration = { from: 2 | 3; to: 3; migrated: boolean; rows: RowCounts };

// The maintenance CLI additionally owns the original runner flock and requires
// idle services, no spool and adequate temporary space. Opening never migrates.
export function migrateDenseUrlStorage(db: DatabaseSync): DenseUrlMigration {
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  try {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='writer_lock'").get()
      && db.prepare('SELECT 1 FROM writer_lock LIMIT 1').get()) throw Error('DENSE_MIGRATION_WRITER_ACTIVE');
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='url_values'").get()) {
      validateDenseUrlStorage(db); const rows = counts(db); db.exec('COMMIT');
      return { from: 3, to: 3, migrated: false, rows };
    }
    for (const table of TABLES) validateColumns(db, table, false);
    assertIndex(db, 'scope_urls', 'scope_discovery', ['scope_kind', 'scope_id', 'baseline', 'kind', 'first_seen']);
    refuseCustomSchema(db);
    indexFamily(db, 'urls', [{ origin: 'u', columns: ['url'], unique: true }]);
    for (const table of TABLES.slice(1)) indexFamily(db, table, [
      { origin: 'pk', columns: KEYS[table], unique: true },
      ...(table === 'scope_urls' ? [{ origin: 'c', name: 'scope_discovery', columns: ['scope_kind', 'scope_id', 'baseline', 'kind', 'first_seen'], unique: false }] : []),
    ]);
    for (const table of ['url_values', ...TABLES]) {
      if (db.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(`dense_stage_${table}`)) throw Error('DENSE_MIGRATION_STAGING_EXISTS');
    }
    const rows = counts(db);
    const schema = DENSE_URL_SCHEMA.replace(/\b(url_values|urls|scope_urls|endpoint_urls|binding_urls)\b/g, 'dense_stage_$1')
      .replace(/CREATE INDEX IF NOT EXISTS [^;]+;/g, '');
    db.exec(schema);
    for (const table of TABLES) {
      const fields = TEXT_FIELDS[table];
      // CROSS JOIN fixes the old table as the outer loop: one scan per table,
      // instead of scanning a multi-gigabyte table again for every text column.
      const slots = fields.map((_, i) => `SELECT ${i} AS slot`).join(' UNION ALL ');
      const value = fields.map((field, i) => `WHEN ${i} THEN old.${field}`).join(' ');
      db.exec(`INSERT OR IGNORE INTO dense_stage_url_values(value) SELECT CASE slot ${value} END FROM ${table} old CROSS JOIN (${slots})`);
    }
    db.function(HASH_FUNCTION, { deterministic: true }, value => {
      if (typeof value !== 'string') throw Error('INVALID_DENSE_URL_VALUE');
      return hashUrl(value);
    });
    for (const table of TABLES) {
      const joins = TEXT_FIELDS[table].map((field, i) => `JOIN dense_stage_url_values d${i} ON d${i}.value=old.${field}`).join(' ');
      const selected = V2_COLUMNS[table].flatMap(field => field === 'url' ? [`old.url`, `${HASH_FUNCTION}(old.url)`]
        : [TEXT_FIELDS[table].includes(field) ? `d${TEXT_FIELDS[table].indexOf(field)}.id` : `old.${field}`]);
      const parent = table === 'urls' ? '' : 'JOIN dense_stage_urls parent ON parent.id=old.url_id';
      db.exec(`INSERT INTO dense_stage_${table} SELECT ${selected.join(',')} FROM ${table} old ${parent} ${joins}`);
    }
    const copied = counts(db, 'dense_stage_');
    for (const table of TABLES) {
      if (rows[table] !== copied[table]) throw Error(`DENSE_MIGRATION_ROW_MISMATCH:${table}`);
      const keyJoins = KEYS[table].filter(field => TEXT_FIELDS[table].includes(field))
        .map((field, i) => `LEFT JOIN dense_stage_url_values key${i} ON key${i}.value=old.${field}`).join(' ');
      const keyFields = KEYS[table].filter(field => TEXT_FIELDS[table].includes(field));
      const match = KEYS[table].map(field => TEXT_FIELDS[table].includes(field)
        ? `new.${field}_id=key${keyFields.indexOf(field)}.id` : `new.${field}=old.${field}`).join(' AND ');
      const decoded = TEXT_FIELDS[table].map((field, i) => `LEFT JOIN dense_stage_url_values value${i} ON value${i}.id=new.${field}_id`).join(' ');
      const fields = V2_COLUMNS[table].map(field => TEXT_FIELDS[table].includes(field)
        ? `old.${field} IS NOT value${TEXT_FIELDS[table].indexOf(field)}.value` : `old.${field} IS NOT new.${field}`);
      if (table === 'urls') fields.push(`new.url_hash IS NOT ${HASH_FUNCTION}(old.url)`);
      const missing = table === 'urls' ? 'new.id IS NULL' : 'new.url_id IS NULL';
      if (db.prepare(`SELECT 1 FROM ${table} old ${keyJoins} LEFT JOIN dense_stage_${table} new ON ${match} ${decoded} WHERE ${missing} OR ${fields.join(' OR ')} LIMIT 1`).get()) throw Error(`DENSE_MIGRATION_VALUE_MISMATCH:${table}`);
    }
    for (const table of [...TABLES].reverse()) db.exec(`DROP TABLE ${table}`);
    db.exec('ALTER TABLE dense_stage_url_values RENAME TO url_values');
    for (const table of TABLES) db.exec(`ALTER TABLE dense_stage_${table} RENAME TO ${table}`);
    db.exec('CREATE INDEX url_exact_lookup ON urls(url_hash); CREATE INDEX scope_discovery ON scope_urls(scope_kind_id,scope_id_id,baseline,kind_id,first_seen_id)');
    validateDenseUrlStorage(db);
    db.exec('COMMIT');
    return { from: 2, to: 3, migrated: true, rows };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
