#!/usr/bin/python3
"""Losslessly compress retained Clinic backup copies; preview unless --apply."""
import argparse
from contextlib import contextmanager
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import tempfile

ROOT = Path('/srv/clinic-signals-ru/backups')
MAIN = 'clinic-signals.sqlite3'
DATABASES = {MAIN, 'national-inventory.sqlite3', 'workspaces.sqlite3', 'access-requests.sqlite3'}
BACKUP = re.compile(r'backup-\d{8}T\d{12}Z')
SHA = re.compile(r'[a-f0-9]{64}')
CHUNK = 1024 * 1024
MAX_FILE = 16 * 1024**3
FLOOR = 50 * 1024**3


def plain(path, directory=False):
    info = path.lstat()
    expected = stat.S_ISDIR if directory else stat.S_ISREG
    if not expected(info.st_mode) or path.resolve(strict=True) != path.absolute():
        raise ValueError('Linked or nonregular backup path')
    if not directory and info.st_nlink != 1:
        raise ValueError('Multiply linked backup file')
    return info


def identity(path):
    info = plain(path)
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns,
        info.st_ctime_ns, info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode))


def unchanged(path, expected):
    if identity(path) != expected:
        raise ValueError('Backup file changed during compaction')


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        while block := stream.read(CHUNK):
            result.update(block)
    return result.hexdigest()


def verify_gzip(path, raw_bytes, raw_sha):
    before = identity(path)
    actual, size = hashlib.sha256(), 0
    with gzip.open(path, 'rb') as stream:
        while block := stream.read(CHUNK):
            size += len(block)
            if size > raw_bytes or size > MAX_FILE:
                raise ValueError('Decoded backup exceeds its declared size')
            actual.update(block)
    if size != raw_bytes or actual.hexdigest() != raw_sha:
        raise ValueError('Decoded backup does not match the original SHA256')
    result = digest(path)
    unchanged(path, before)
    return result


def manifest(snapshot):
    plain(snapshot, True)
    if not BACKUP.fullmatch(snapshot.name):
        raise ValueError('Unexpected backup directory name')
    path = snapshot / 'manifest.json'
    before = identity(path)
    if before[2] > 65536:
        raise ValueError('Oversized manifest')
    raw = path.read_bytes()
    value = json.loads(raw)
    rows = value.get('databases')
    if value.get('method') != 'sqlite-online-backup' or not isinstance(rows, list) or not 1 <= len(rows) <= 4:
        raise ValueError('Unknown backup manifest')
    names, allowed = set(), {'manifest.json'}
    main = None
    for row in rows:
        name = row.get('name')
        filename = row.get('file', name)
        encoding = row.get('encoding')
        if name not in DATABASES or name in names or not SHA.fullmatch(str(row.get('sha256', ''))):
            raise ValueError('Invalid database identity or digest')
        names.add(name)
        if (filename, encoding) not in ((name, None), (name + '.gz', 'gzip')):
            raise ValueError('Unknown backup encoding')
        info = plain(snapshot / filename)
        if type(row.get('bytes')) is not int or not 0 < row['bytes'] <= MAX_FILE or info.st_size != row['bytes']:
            raise ValueError('Backup size differs from the manifest')
        allowed.add(filename)
        if name == MAIN:
            main = row
            allowed.update((MAIN, MAIN + '.gz'))
    if main is None:
        raise ValueError('Main backup database is absent')
    for entry in snapshot.iterdir():
        info = plain(entry)
        if entry.name in allowed:
            continue
        if any(entry.name == name + '-wal' for name in DATABASES) and info.st_size == 0:
            continue
        if any(entry.name == name + '-shm' for name in DATABASES) and info.st_size <= 32768:
            continue
        raise ValueError('Unrecognized backup file')
    unchanged(path, before)
    return value, main, before


def production_guard(snapshot):
    state = subprocess.run(['systemctl', 'show', 'clinic-signals-ru-backup.service',
        '--property=ActiveState', '--value'], capture_output=True, text=True, check=True, timeout=5)
    if state.stdout.strip() not in ('inactive', 'failed'):
        raise RuntimeError('Backup service is not idle')
    for proc in Path('/proc').iterdir():
        if not proc.name.isdigit() or proc.name == str(os.getpid()):
            continue
        try:
            links = [proc / 'cwd', proc / 'exe', *(proc / 'fd').iterdir()]
            for link in links:
                try:
                    target = os.readlink(link).removesuffix(' (deleted)')
                    if target == str(snapshot) or target.startswith(str(snapshot) + '/'):
                        raise RuntimeError('Backup is referenced by a live process')
                except (FileNotFoundError, ProcessLookupError):
                    pass
            for line in (proc / 'maps').read_text().splitlines():
                parts = line.split(maxsplit=5)
                if len(parts) == 6 and parts[5].startswith(str(snapshot) + '/'):
                    raise RuntimeError('Backup is mapped by a live process')
        except (FileNotFoundError, ProcessLookupError):
            pass


def fsync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_manifest(path, value, previous):
    fd, temporary = tempfile.mkstemp(prefix='.manifest-compact-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write((json.dumps(value, indent=2) + '\n').encode())
            stream.flush()
            os.fchown(stream.fileno(), previous[5], previous[6])
            os.fchmod(stream.fileno(), previous[7])
            os.fsync(stream.fileno())
        unchanged(path, previous)
        os.replace(temporary, path)
        fsync_directory(path.parent)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def compact(snapshot, apply=False, guard=production_guard, free_space=None,
            after_verified=None, after_manifest=None):
    snapshot = Path(snapshot).absolute()
    value, row, manifest_before = manifest(snapshot)
    raw, target = snapshot / MAIN, snapshot / (MAIN + '.gz')
    report = {'snapshot': snapshot.name, 'status': 'preview', 'apply': apply}
    if row.get('encoding') == 'gzip' and not raw.exists():
        return {**report, 'status': 'already_compressed', 'stored_bytes': row['bytes']}
    raw_before = identity(raw)
    raw_allocated = raw.stat().st_blocks * 512
    if not 0 < raw_before[2] <= MAX_FILE:
        raise ValueError('Original backup exceeds the file bound')
    raw_sha = row.get('uncompressedSha256') if row.get('encoding') == 'gzip' else row['sha256']
    if not SHA.fullmatch(str(raw_sha)):
        raise ValueError('Original digest is unavailable for recovery')
    if row.get('encoding') == 'gzip' and row.get('uncompressedBytes') != raw_before[2]:
        raise ValueError('Recovery size differs from the original')
    report['raw_bytes'] = raw_before[2]
    if not apply:
        return report
    guard(snapshot)
    free_space = free_space or (lambda: shutil.disk_usage(snapshot).free)
    allowance = raw_before[2] + max(64 * 1024**2, raw_before[2] // 100)
    if not target.exists() and free_space() < FLOOR + allowance:
        raise RuntimeError('Insufficient space above the preservation floor')
    temporary = None
    try:
        if not target.exists():
            fd, temporary = tempfile.mkstemp(prefix='.backup-compact-', dir=snapshot)
            seen, actual = 0, hashlib.sha256()
            with os.fdopen(fd, 'wb') as outgoing, raw.open('rb') as incoming:
                os.fchown(outgoing.fileno(), raw_before[5], raw_before[6])
                os.fchmod(outgoing.fileno(), raw_before[7])
                with gzip.GzipFile(filename='', fileobj=outgoing, mode='wb', compresslevel=1, mtime=0) as encoded:
                    while block := incoming.read(CHUNK):
                        seen += len(block)
                        if seen > raw_before[2] or outgoing.tell() > allowance:
                            raise ValueError('Backup changed or exceeded its output bound')
                        actual.update(block)
                        encoded.write(block)
                        if seen % (32 * CHUNK) == 0 and free_space() < FLOOR:
                            raise RuntimeError('Shared free space fell below the preservation floor')
                outgoing.flush()
                os.fsync(outgoing.fileno())
            if seen != raw_before[2] or actual.hexdigest() != raw_sha:
                raise ValueError('Original backup differs from its manifest SHA256')
            unchanged(raw, raw_before)
            candidate = Path(temporary)
        else:
            candidate = target
            if digest(raw) != raw_sha:
                raise ValueError('Original backup differs from its manifest SHA256')
        encoded_before = identity(candidate)
        compressed_sha = verify_gzip(candidate, raw_before[2], raw_sha)
        compressed_bytes = candidate.stat().st_size
        if compressed_bytes >= raw_before[2]:
            return {**report, 'status': 'not_smaller'}
        if after_verified:
            after_verified()
        guard(snapshot)
        unchanged(raw, raw_before)
        unchanged(snapshot / 'manifest.json', manifest_before)
        unchanged(candidate, encoded_before)
        if temporary:
            os.link(temporary, target, follow_symlinks=False)
            os.unlink(temporary)
            temporary = None
            fsync_directory(snapshot)
        target_before = identity(target)
        if row.get('encoding') == 'gzip':
            if row['sha256'] != compressed_sha:
                raise ValueError('Stored gzip differs from the manifest')
        else:
            row.update({'file': MAIN + '.gz', 'encoding': 'gzip', 'bytes': compressed_bytes,
                'sha256': compressed_sha, 'uncompressedBytes': raw_before[2],
                'uncompressedSha256': raw_sha})
            atomic_manifest(snapshot / 'manifest.json', value, manifest_before)
        manifest_after = identity(snapshot / 'manifest.json')
        if after_manifest:
            after_manifest()
        guard(snapshot)
        unchanged(raw, raw_before)
        unchanged(target, target_before)
        unchanged(snapshot / 'manifest.json', manifest_after)
        if free_space() < FLOOR:
            raise RuntimeError('Shared free space fell below the preservation floor')
        raw.unlink()
        fsync_directory(snapshot)
        return {**report, 'status': 'compressed', 'stored_bytes': compressed_bytes,
            'reclaimed_allocated_bytes': raw_allocated - target.stat().st_blocks * 512,
            'original_sha256': raw_sha, 'round_trip_verified': True}
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


@contextmanager
def original_lock(path, create=False):
    flags = os.O_RDONLY | os.O_NOFOLLOW
    if create:
        flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW
    fd = os.open(path, flags, 0o600)
    try:
        before = identity(path)
        actual = os.fstat(fd)
        if (actual.st_dev, actual.st_ino) != before[:2]:
            raise ValueError('Maintenance lock changed')
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        unchanged(path, before)
        yield
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--max-backups', type=int, choices=(1, 2, 3), default=3)
    args = parser.parse_args()
    def terminate(signum, _frame):
        raise SystemExit(128 + signum)
    signal.signal(signal.SIGTERM, terminate)
    os.umask(0o077)
    plain(ROOT, True)
    snapshots = sorted(path for path in ROOT.iterdir() if BACKUP.fullmatch(path.name))[-3:]
    snapshots = snapshots[:args.max_backups]
    if args.apply and os.geteuid() != 0:
        raise SystemExit('Root required for protected process inspection')
    if args.apply:
        with original_lock(Path('/run/lock/shared-project-retention.lock'), create=True), original_lock(ROOT / '.backup.lock'):
            for snapshot in snapshots:
                print(json.dumps({'snapshot': snapshot.name, 'status': 'starting'}), flush=True)
                print(json.dumps(compact(snapshot, apply=True)), flush=True)
    else:
        for snapshot in snapshots:
            print(json.dumps(compact(snapshot)), flush=True)


if __name__ == '__main__':
    main()
