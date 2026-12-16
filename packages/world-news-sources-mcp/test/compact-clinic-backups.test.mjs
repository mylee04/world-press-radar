import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('../scripts/compact-clinic-backups.py', import.meta.url));
const harness = String.raw`
import gzip, hashlib, importlib.util, json, pathlib, sys, tempfile
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('compact', sys.argv[1])
helper = importlib.util.module_from_spec(spec); spec.loader.exec_module(helper)
with tempfile.TemporaryDirectory(prefix='clinic-backup-compact-fixture-') as directory:
    snapshot = pathlib.Path(directory).resolve() / 'backup-20261201T043012345678Z'; snapshot.mkdir()
    original = (b'original fixture data\x00' * 10000) + bytes(range(256))
    raw = snapshot / helper.MAIN; raw.write_bytes(original)
    row = {'name': helper.MAIN, 'file': helper.MAIN, 'bytes': len(original), 'encoding': None,
        'sha256': hashlib.sha256(original).hexdigest(), 'uncompressedBytes': len(original)}
    value = {'createdAt': '2026-12-01T04:30:00Z', 'method': 'sqlite-online-backup',
        'databases': [row], 'customPreserved': {'history': 'same source version'}}
    manifest = snapshot / 'manifest.json'; manifest.write_text(json.dumps(value))
    before_manifest = manifest.read_bytes()
    def apply(**kwargs):
        return helper.compact(snapshot, apply=True, guard=lambda path: None,
            free_space=lambda: helper.FLOOR + helper.MAX_FILE * 2, **kwargs)
    exec(sys.argv[2])
`;

function run(code) {
  const result = spawnSync('python3', ['-c', harness, helper, code], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('preview preserves files and apply round-trips exact bytes and historical manifest fields', () => {
  const result = run(String.raw`
preview = helper.compact(snapshot)
preview_preserved = raw.read_bytes() == original and manifest.read_bytes() == before_manifest
result = apply()
updated = json.loads(manifest.read_text()); item = updated['databases'][0]
target = snapshot / item['file']
again = apply()
print(json.dumps({'preview': preview['status'], 'preview_preserved': preview_preserved,
    'verified': result['round_trip_verified'], 'raw_removed': not raw.exists(),
    'exact': gzip.decompress(target.read_bytes()) == original,
    'encoded_digest': hashlib.sha256(target.read_bytes()).hexdigest() == item['sha256'],
    'original_digest': item['uncompressedSha256'] == row['sha256'],
    'history': updated['customPreserved'], 'repeat': again['status']}))
`);
  assert.deepEqual(result, { preview: 'preview', preview_preserved: true, verified: true,
    raw_removed: true, exact: true, encoded_digest: true, original_digest: true,
    history: { history: 'same source version' }, repeat: 'already_compressed' });
});

test('a mismatched source SHA keeps the original manifest and raw bytes', () => {
  assert.deepEqual(run(String.raw`
value['databases'][0]['sha256'] = '0' * 64; manifest.write_text(json.dumps(value))
protected_manifest = manifest.read_bytes()
try: apply()
except ValueError: pass
else: raise AssertionError('mismatched digest accepted')
print(json.dumps({'raw': raw.read_bytes() == original,
    'manifest': manifest.read_bytes() == protected_manifest,
    'files': sorted(p.name for p in snapshot.iterdir())}))
`), { raw: true, manifest: true, files: ['clinic-signals.sqlite3', 'manifest.json'] });
});

test('a raw file changed after verification is preserved and never published', () => {
  assert.deepEqual(run(String.raw`
changed = original + b'new bytes'
try: apply(after_verified=lambda: raw.write_bytes(changed))
except ValueError: pass
else: raise AssertionError('changed file accepted')
print(json.dumps({'changed_preserved': raw.read_bytes() == changed,
    'manifest': manifest.read_bytes() == before_manifest,
    'files': sorted(p.name for p in snapshot.iterdir())}))
`), { changed_preserved: true, manifest: true, files: ['clinic-signals.sqlite3', 'manifest.json'] });
});

test('interruption after manifest commit preserves both representations and a retry safely finishes', () => {
  assert.deepEqual(run(String.raw`
def interrupt(): raise SystemExit(143)
try: apply(after_manifest=interrupt)
except SystemExit: pass
else: raise AssertionError('interruption ignored')
both = raw.read_bytes() == original and gzip.decompress((snapshot / (helper.MAIN + '.gz')).read_bytes()) == original
result = apply()
print(json.dumps({'both_before_retry': both, 'retry_verified': result['round_trip_verified'],
    'raw_removed': not raw.exists(), 'repeat': apply()['status']}))
`), { both_before_retry: true, retry_verified: true, raw_removed: true, repeat: 'already_compressed' });
});

test('unknown gzip files, symlinks and preservation-floor failures leave original data intact', () => {
  assert.deepEqual(run(String.raw`
target = snapshot / (helper.MAIN + '.gz'); target.write_bytes(b'unknown gzip bytes')
try: apply()
except (OSError, ValueError): pass
else: raise AssertionError('unknown encoding accepted')
unknown = target.read_bytes() == b'unknown gzip bytes'; target.unlink()
target.symlink_to(raw)
try: apply()
except ValueError: pass
else: raise AssertionError('symlink accepted')
linked = target.is_symlink(); target.unlink()
try: helper.compact(snapshot, apply=True, guard=lambda path: None, free_space=lambda: helper.FLOOR)
except RuntimeError: pass
else: raise AssertionError('insufficient headroom accepted')
print(json.dumps({'unknown_kept': unknown, 'link_kept': linked,
    'raw_kept': raw.read_bytes() == original, 'manifest_kept': manifest.read_bytes() == before_manifest}))
`), { unknown_kept: true, link_kept: true, raw_kept: true, manifest_kept: true });
});

test('held original backup lock refuses another compaction coordinator', () => {
  assert.deepEqual(run(String.raw`
lock = snapshot.parent / '.backup.lock'; lock.write_text('')
before = lock.stat().st_ino
with helper.original_lock(lock):
    try:
        with helper.original_lock(lock): pass
    except BlockingIOError: refused = True
    else: refused = False
print(json.dumps({'refused': refused, 'lock_inode_same': lock.stat().st_ino == before,
    'raw_kept': raw.read_bytes() == original}))
`), { refused: true, lock_inode_same: true, raw_kept: true });
});
