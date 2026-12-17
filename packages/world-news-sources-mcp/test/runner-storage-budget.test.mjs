import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('../ops/runner-storage-budget.py', import.meta.url));
const gib = 1024 ** 3;
const baseline = 223834112;
const harness = String.raw`
import contextlib, datetime, hashlib, importlib.util, io, json, pathlib, sys, tempfile, types
from unittest.mock import patch
sys.dont_write_bytecode = True
def forbidden_sqlite(*args, **kwargs):
    raise AssertionError("Storage reporting must not open SQLite")
sys.modules["sqlite3"] = types.SimpleNamespace(connect=forbidden_sqlite)
spec = importlib.util.spec_from_file_location("storage_budget", sys.argv[1])
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
options = json.loads(sys.argv[2])
with tempfile.TemporaryDirectory(prefix="wns-storage-report-") as directory:
    base = pathlib.Path(directory).resolve()
    db = base / "activity.sqlite"
    if not options.get("missing"):
        with db.open("wb") as stream:
            stream.write(b"stat-only fixture, deliberately not SQLite")
            stream.truncate(options.get("db_bytes", 4096))
    if options.get("wal_bytes"):
        with pathlib.Path(str(db) + "-wal").open("wb") as stream:
            stream.write(b"retained pending bytes")
            stream.truncate(options["wal_bytes"])
    at = datetime.datetime(2026, 10, 18, 4, tzinfo=datetime.timezone.utc)
    previous = None
    if "previous_bytes" in options:
        stat = db.stat()
        previous = {"report_version": 1, "mode": options.get("previous_mode", "activity"),
            "phase": options.get("previous_phase", "after"),
            "ledger_identity": {"device": stat.st_dev, "inode": stat.st_ino + int(options.get("different_ledger", False))},
            "ledger_bytes": options["previous_bytes"],
            "observed_at": helper.utc_text(at - datetime.timedelta(hours=options.get("elapsed_hours", 24)))}
        if "previous_free_bytes" in options:
            previous["filesystem_free_bytes"] = options["previous_free_bytes"]
        if "previous_epoch" in options:
            previous["ledger_storage_epoch"] = options["previous_epoch"]
    if "epoch" in options:
        state = base / "state"; state.mkdir()
        (state / "storage-policy.json").write_text(json.dumps({"ledger_storage_epoch": options["epoch"]}))
    if "history" in options:
        directory = base / "state/storage-budget"; directory.mkdir(parents=True)
        stat = db.stat()
        rows = [{"report_version": 1, "mode": "activity", "phase": "after",
            "ledger_identity": {"device": stat.st_dev, "inode": stat.st_ino},
            "ledger_storage_epoch": options.get("epoch", "legacy"),
            "observed_at": helper.utc_text(at - datetime.timedelta(hours=row["hours"])),
            **{key: value for key, value in row.items() if key != "hours"}} for row in options["history"]]
        (directory / "history.jsonl").write_text("\n".join(json.dumps(row) for row in rows))
    def snapshot():
        result = {}
        for path in base.rglob("*"):
            if not path.is_file(): continue
            stat = path.stat()
            with path.open("rb") as stream:
                first = stream.read(64)
                stream.seek(max(0, stat.st_size - 64))
                last = stream.read(64)
            result[str(path.relative_to(base))] = {"bytes": stat.st_size, "mtime_ns": stat.st_mtime_ns,
                "inode": stat.st_ino, "end_bytes": hashlib.sha256(first + last).hexdigest()}
        return result
    before = snapshot()
    filesystem = types.SimpleNamespace(f_bavail=options.get("free_bytes", 100 * helper.GIB), f_frsize=1)
    result, error = None, None
    with patch.object(helper.os, "statvfs", return_value=filesystem):
        try:
            result = helper.build_report(db, base, options.get("phase", "after"), "activity", options.get("max_db_mib", 16384), previous, at)
        except Exception as failure:
            error = {"type": type(failure).__name__, "message": str(failure)}
    print(json.dumps({"report": result, "error": error, "before": before, "after": snapshot()}))
`;

function run(options = {}) {
  const result = spawnSync('python3', ['-c', harness, helper, JSON.stringify(options)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('reports a 16 GiB bounded cap and a separate filesystem forecast with explicit baseline provenance', () => {
  const result = run({ db_bytes: 6 * gib, wal_bytes: 8 * 1024 ** 2 });
  const report = result.report;
  assert.equal(result.error, null);
  assert.equal(report.collector_max_db_mib, 16384);
  assert.equal(report.ledger_bytes, 6 * gib + 8 * 1024 ** 2);
  assert.equal(report.ledger_cap_bytes, 16 * gib);
  assert.equal(report.forecast_daily_growth_bytes, baseline);
  assert.match(report.baseline.provenance, /recent two-cycle/);
  assert.equal(report.filesystem_floor_bytes, 50 * gib);
  assert.equal(report.filesystem_preflight_required_bytes, 52 * gib);
  assert.equal(report.forecast_is_guarantee, false);
  assert.equal(report.other_filesystem_writers_modeled, false);
  assert.deepEqual(report.warning_codes, ['ledger_cap_within_60_days']);
  assert.deepEqual(result.before, result.after);
});

test('uses faster measured growth over a sufficiently separated sample and clamps negative growth to zero', () => {
  const growing = run({ db_bytes: 6 * gib, previous_bytes: 5 * gib, elapsed_hours: 48 }).report;
  assert.equal(growing.measured_daily_growth_bytes, gib / 2);
  assert.equal(growing.forecast_daily_growth_bytes, gib / 2);
  assert.equal(growing.forecast_growth_basis, 'measured_above_baseline');
  assert.equal(growing.ledger_forecast.estimated_days_remaining, 20);
  const checkpointed = run({ db_bytes: 5 * gib, previous_bytes: 6 * gib, elapsed_hours: 24 }).report;
  assert.equal(checkpointed.measured_daily_growth_bytes, 0);
  assert.equal(checkpointed.forecast_daily_growth_bytes, baseline);
  assert.equal(checkpointed.forecast_growth_basis, 'baseline_floor');
});

test('does not extrapolate short, future or different-ledger samples', () => {
  for (const [extra, status] of [
    [{ elapsed_hours: 1 }, 'sample_interval_too_short'],
    [{ elapsed_hours: -1 }, 'previous_sample_in_future'],
    [{ different_ledger: true }, 'ledger_identity_changed'],
  ]) {
    const report = run({ db_bytes: 6 * gib, previous_bytes: 5 * gib, free_bytes: 60 * gib, previous_free_bytes: 100 * gib, ...extra }).report;
    assert.equal(report.sample_status, status);
    assert.equal(report.measured_daily_growth_bytes, null);
    assert.equal(report.forecast_daily_growth_bytes, baseline);
    assert.equal(report.filesystem_sample_status, status);
    assert.equal(report.filesystem_measured_daily_decline_bytes, null);
    assert.equal(report.filesystem_forecast_daily_decline_bytes, baseline);
  }
});

test('warns on rapid total filesystem consumption while retaining the slower independent ledger forecast', () => {
  const report = run({ db_bytes: 6 * gib, previous_bytes: 6 * gib - 32 * 1024 ** 2,
    free_bytes: 60 * gib, previous_free_bytes: 72 * gib, elapsed_hours: 24 }).report;
  assert.equal(report.measured_daily_growth_bytes, 32 * 1024 ** 2);
  assert.equal(report.forecast_daily_growth_bytes, baseline);
  assert.equal(report.filesystem_measured_daily_decline_bytes, 12 * gib);
  assert.equal(report.filesystem_forecast_daily_decline_bytes, 12 * gib);
  assert.equal(report.filesystem_forecast_rate_basis, 'measured_total_filesystem_decline');
  assert.equal(report.filesystem_preflight_forecast.estimated_days_remaining, 0.67);
  assert.ok(report.warning_codes.includes('filesystem_preflight_within_14_days'));
  assert.ok(!report.warning_codes.includes('ledger_cap_within_14_days'));
  assert.equal(report.filesystem_forecast_includes_total_measured_decline, true);
  assert.equal(report.other_filesystem_writers_attributed, false);
  assert.equal(report.forecast_is_guarantee, false);
});

test('clamps filesystem reclamation to zero without crediting it against ongoing news growth', () => {
  const report = run({ db_bytes: 6 * gib, previous_bytes: 5.5 * gib,
    free_bytes: 80 * gib, previous_free_bytes: 60 * gib, elapsed_hours: 24 }).report;
  assert.equal(report.filesystem_measured_daily_decline_bytes, 0);
  assert.equal(report.filesystem_forecast_daily_decline_bytes, gib / 2);
  assert.equal(report.filesystem_forecast_rate_basis, 'conservative_news_growth');
  assert.equal(report.filesystem_preflight_forecast.estimated_days_remaining, 56);
  assert.ok(report.forecast_limitations.some(value => value.includes('Cleanup or reclamation can mask')));
});

test('falls back gracefully for missing or invalid filesystem readings and non-completed activity samples', () => {
  for (const extra of [{}, ...[null, -1, true, '100'].map(previous_free_bytes => ({ previous_free_bytes })),
    { previous_free_bytes: 100 * gib, previous_mode: 'health' },
    { previous_free_bytes: 100 * gib, previous_phase: 'before' }]) {
    const report = run({ db_bytes: 6 * gib, previous_bytes: 6 * gib, free_bytes: 60 * gib, ...extra }).report;
    assert.equal(report.filesystem_measured_daily_decline_bytes, null);
    assert.equal(report.filesystem_forecast_daily_decline_bytes, baseline);
    assert.equal(report.filesystem_forecast_rate_basis, 'conservative_news_growth');
    assert.equal(report.filesystem_forecast_includes_total_measured_decline, false);
  }
});

test('distinguishes impending ledger cap from filesystem reserve warnings', () => {
  const ledgerLimited = run({ db_bytes: 7 * gib, max_db_mib: 8192, free_bytes: 60 * gib }).report;
  assert.ok(ledgerLimited.warning_codes.includes('ledger_cap_within_14_days'));
  assert.ok(!ledgerLimited.warning_codes.some(code => code.startsWith('filesystem_')));
  const diskLimited = run({ db_bytes: 6 * gib, free_bytes: 51 * gib }).report;
  assert.ok(diskLimited.warning_codes.includes('filesystem_free_below_52_gib_preflight'));
  assert.ok(!diskLimited.warning_codes.includes('filesystem_free_below_50_gib_floor'));
  assert.ok(!diskLimited.warning_codes.includes('ledger_cap_within_14_days'));
});

test('warns at 80 percent even when the estimate remains beyond 14 days, and reports exhausted limits', () => {
  const high = run({ db_bytes: 13 * gib }).report;
  assert.ok(high.warning_codes.includes('ledger_utilization_at_least_80_percent'));
  assert.ok(!high.warning_codes.includes('ledger_cap_within_14_days'));
  const full = run({ db_bytes: 16 * gib, free_bytes: 50 * gib }).report;
  assert.ok(full.warning_codes.includes('ledger_cap_exhausted'));
  assert.equal(full.ledger_forecast.estimated_days_remaining, 0);
  assert.ok(!full.warning_codes.includes('filesystem_free_below_50_gib_floor'));
  assert.equal(full.filesystem_floor_forecast.estimated_days_remaining, 0);
});

test('reads file metadata without opening SQLite, creating backups or changing invalid SQLite fixture bytes', () => {
  const result = run({ wal_bytes: 4096 });
  assert.equal(result.error, null);
  assert.equal(result.report.opens_sqlite, false);
  assert.equal(result.report.changes_limits, false);
  assert.equal(result.report.deletes_files, false);
  assert.deepEqual(Object.keys(result.after).sort(), ['activity.sqlite', 'activity.sqlite-wal']);
  assert.deepEqual(result.after, result.before);
  const missing = run({ missing: true });
  assert.equal(missing.error.type, 'FileNotFoundError');
  assert.deepEqual(missing.after, {});
});

test('rejects collector limits outside the existing supported upper bound', () => {
  for (const max_db_mib of [0, 16385, 1.5]) {
    const result = run({ max_db_mib });
    assert.equal(result.error.type, 'ValueError');
    assert.deepEqual(result.before, result.after);
  }
});

test('separates a new storage epoch even when the ledger inode is unchanged', () => {
  const result = run({ epoch: 'url-storage-v3-test', db_bytes: 3 * gib, previous_bytes: 10 * gib,
    previous_free_bytes: 70 * gib, previous_epoch: 'legacy' });
  const report = result.report;
  assert.equal(report.ledger_storage_epoch, 'url-storage-v3-test');
  assert.equal(report.sample_status, 'storage_epoch_changed');
  assert.equal(report.measured_daily_growth_bytes, null);
  assert.equal(report.filesystem_sample_status, 'storage_epoch_changed');
  assert.equal(report.filesystem_measured_daily_decline_bytes, null);
  assert.equal(report.completed_activity_sample_count, 1);
  assert.equal(report.forecast_daily_growth_bytes, baseline);
  assert.equal(report.forecast_growth_basis, 'legacy_planning_baseline_new_format_pending');
  assert.match(report.forecast_growth_provenance, /new format not measured/);
  assert.deepEqual(result.before, result.after);
});

test('replaces the old floor after two completed same-epoch cycles and keeps hourly inactivity out of growth', () => {
  const size = 3 * gib;
  const result = run({ epoch: 'url-storage-v3-test', phase: 'before', db_bytes: size,
    previous_bytes: size, previous_epoch: 'url-storage-v3-test',
    history: [{ hours: 48, ledger_bytes: size - 16 * 1024 ** 2 }, { hours: 24, ledger_bytes: size }] });
  const report = result.report;
  assert.equal(report.completed_activity_sample_count, 2);
  assert.equal(report.positive_completed_activity_windows, 1);
  assert.equal(report.measured_daily_growth_bytes, 16 * 1024 ** 2);
  assert.equal(report.forecast_daily_growth_bytes, 24 * 1024 ** 2);
  assert.equal(report.growth_safety_factor, 1.5);
  assert.equal(report.growth_measurement_state, 'measured_completed_activity');
  assert.equal(report.forecast_growth_basis, 'completed_activity_rate_with_safety_factor');
  assert.deepEqual(result.before, result.after);
});

test('does not turn a completed shrink, a different epoch or monitor records into a measured new-format rate', () => {
  const size = 3 * gib;
  const report = run({ epoch: 'url-storage-v3-test', phase: 'before', db_bytes: size,
    history: [{ hours: 72, ledger_bytes: size - gib, ledger_storage_epoch: 'old-epoch' },
      { hours: 48, ledger_bytes: size + gib }, { hours: 24, ledger_bytes: size },
      { hours: 12, ledger_bytes: size + gib, sample_context: 'hourly_capacity_monitor' }] }).report;
  assert.equal(report.completed_activity_sample_count, 2);
  assert.equal(report.positive_completed_activity_windows, 0);
  assert.equal(report.measured_daily_growth_bytes, null);
  assert.equal(report.growth_measurement_state, 'new_format_measurement_pending');
  assert.equal(report.forecast_daily_growth_bytes, baseline);
  const tiny = run({ epoch: 'url-storage-v3-test', phase: 'before', db_bytes: size,
    history: [{ hours: 48, ledger_bytes: size - 1 }, { hours: 24, ledger_bytes: size }] }).report;
  assert.equal(tiny.forecast_daily_growth_bytes, 1024 ** 2);
});

test('uses at most seven recent completed samples and warns for ledger planning before the 14-day limit', () => {
  const size = 3 * gib;
  const report = run({ epoch: 'url-storage-v3-test', phase: 'before', db_bytes: size,
    history: Array.from({ length: 8 }, (_, i) => ({ hours: i * 24, ledger_bytes: size - i * 1024 ** 2 })) }).report;
  assert.equal(report.completed_activity_sample_count, 7);
  assert.equal(report.forecast_daily_growth_bytes, 1.5 * 1024 ** 2);
  const planning = run({ db_bytes: 5 * gib }).report;
  assert.ok(planning.warning_codes.includes('ledger_cap_within_60_days'));
  assert.ok(!planning.warning_codes.includes('ledger_cap_within_14_days'));
  assert.equal(run({ epoch: true }).error.type, 'ValueError');
});
