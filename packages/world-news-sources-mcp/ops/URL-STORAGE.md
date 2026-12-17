# Lossless activity URL storage

Format 3 keeps each exact canonical URL and its stable integer ID. Repeated timestamp, publisher, endpoint, country, normalization and classification strings live once in `url_values`; URL and relationship records refer to their integer dictionary IDs. Dictionary values preserve the original text exactly. Last-observation updates compare the original text values, never dictionary-ID order. Per-row baseline, country and classification meanings remain unchanged.

The long URL is stored once rather than repeated in a unique text index. A nonunique SHA256 index finds possible matches, followed by an exact full-URL comparison. Different URLs with the same hash remain different records. No URL identity, old scope membership or observation expires, and no approximate membership result contributes to NEW counts.

Format 2 remains supported: it keeps URLs under integer IDs but repeats other strings in the relationship tables. Format 1 is also readable and writable by the compatible runtime. Ordinary opens do not migrate an existing ledger. Fresh compatibility ledgers still start at format 2; production conversion to format 3 is explicit. Public snapshots and retained monthly history keep their existing format.

## Format 3 maintenance

Finish the current scheduled activity/health job naturally, then hold its existing `state/run.lock`. Require both services idle, no writer lease or pending spool, a compatible runtime and the no-data-backup policy. Preview reads schema and physical metadata only:

```sh
node scripts/migrate-activity-dense-storage.mjs --db /absolute/path/activity.sqlite
```

The explicitly authorized conversion is:

```sh
node scripts/migrate-activity-dense-storage.mjs --db /absolute/path/activity.sqlite --apply --vacuum
```

One transaction creates the dictionary and replacement URL tables, verifies every mapped field and row count, preserves URL IDs and then replaces the old layout. Non-URL records, binding baselines and public snapshots are preserved separately by the operator workflow. Unknown constraints, dependent schema, orphan rows, active leases and mixed layouts fail closed. After commit, checkpoint and VACUUM reclaim the old pages. A later compaction failure does not undo the already committed format change; keep compatible v3 code active and inspect `conversion_committed` before recovery. The command creates no data backup and makes no publisher request.

The preservation floor remains 50 GiB and the collector planning cap remains 16 GiB. Conversion checks a conservative staging allowance. Post-commit compaction budgets live occupied pages plus rewrite/WAL headroom, avoiding a false refusal caused by the temporarily inflated old-plus-new physical file. Compaction is not a periodic cleanup substitute when the freelist is empty.

## Capacity planning after conversion

The existing storage policy records `ledger_storage_epoch`. Old-format samples are never mixed with new-format growth, even when the database inode survives VACUUM. Until two real completed activity samples at least twelve hours apart exist in the new epoch, reports explicitly retain the old conservative planning baseline and mark the new format as unmeasured. Thereafter they use the maximum positive growth rate from up to seven completed samples, multiplied by 1.5, with a 1 MiB/day minimum. Quiet hourly samples and conversion shrinkage do not become a measured zero growth rate.

Existing daily Telegram summaries carry the storage epoch and measurement state. A ledger forecast within sixty days warns early; within fourteen days it becomes urgent. The 16 GiB and 52/50 GiB guards remain. Exact lifetime identity necessarily grows with unique URLs: this format reduces current storage and bytes per new record, while the measured capacity horizon determines the next lossless storage or capacity decision. It does not promise infinite history on a fixed-size disk.

New ledgers use format 2. Existing format 1 ledgers remain readable and writable by the new collector until explicitly migrated. Opening a ledger does not silently convert it. Public snapshots and retained monthly history keep their existing format.

## Historical format 1 to 2 conversion

Activate a collector that supports both formats before conversion. Require the existing activity and health services to be idle, hold their shared `state/run.lock`, and require no writer lease or pending JSON spool. The CLI refuses a missing, empty, linked, unknown or mixed-format ledger. It reserves no disk space, but requires the 50 GiB floor plus a conservative temporary-space allowance before conversion and compaction. Other filesystem writers can still consume space.

Preview is read-only:

```sh
node scripts/migrate-activity-url-storage.mjs --db /absolute/path/activity.sqlite
```

Under the operator's existing exclusive lock and idle-service checks, convert and reclaim freed pages:

```sh
node scripts/migrate-activity-url-storage.mjs --db /absolute/path/activity.sqlite --apply --vacuum
```

The conversion copies all four URL tables inside one SQLite transaction. It maps exact stored strings without normalizing them again, verifies row counts and every mapped field with indexed joins, then replaces the old tables. A conversion failure rolls back the schema and rows. Collections, metadata, bindings, request budgets, cycles, recovery records and cooldowns are not rewritten. The command does not collect, export, deploy, expire history or create a data backup. SQLite's temporary transaction/WAL files remain necessary for atomicity.

Compaction runs after the conversion commits. If that later step fails, format 2 may already be committed: inspect `storage_version` and `conversion_committed` in the error before recovery. Keep compatible collector code active. Reapplying to format 2 does not repeat conversion; explicit compaction can be retried under the same maintenance checks. Do not restore an older collector that only understands format 1.

## Focused verification

The affected activity, storage, migration and reopen/spool tests cover exact historical fields, baseline exclusion, country/source deduplication, replay, rollback, mixed-schema refusal, unchanged snapshots and actual disk reduction on a bounded repeated-URL fixture. The migration command also passed preview, apply, compaction and idempotent-repeat checks. No unrelated full suite is required for this change.

Operational savings must be measured after actual compaction. A smaller fixture does not establish a production saving rate or guarantee future growth. The existing 16 GiB planning threshold, capacity reports and 52/50 GiB disk checks remain applicable.

## Applied on Oracle, October 18, 2026

The existing authoritative ledger was converted in place under the shared runner lock and compacted at `2026-10-18T05:11:26Z` (00:11 CDT). Its size fell from 6,575,132,672 to 2,696,220,672 bytes: 6.12 GiB to 2.51 GiB, a measured 58.99 percent reduction (3.61 GiB reclaimed). All 2,772,499 canonical URLs and all 5,880,921 scope, 3,150,112 endpoint and 3,189,920 binding relationships were mapped and checked before the old layout was removed.

Before/after fingerprints of every non-URL table matched, including all 81,326 collection observations, original metadata, binding baselines, cycles, request budgets and recovery state. The retained public snapshot was byte-identical. The published plugin returned the same United States UTC October 18 activity: 2,781 newly discovered candidate URLs, unchanged tracking start and 81,326 retained observations. There were no publisher requests, new collections, expired records or data backups. The WAL and pending spool were empty at completion, with about 98.4 GiB free. The existing timers, 16 GiB collector threshold and no-backup policy remain in place.

Code-only release `url-storage-v2-20261018` passed typechecking and the 28 affected runtime tests on Oracle. Only affected checks were used locally and on the runner; no full suite or public-site deployment was added for this storage change. Future daily growth must be measured from real post-conversion cycles; the one-time reduction does not establish a new daily growth rate.

## First scheduled-cycle notification

Oracle runs `world-news-first-v2-monitor.timer` independently of Codex or the owner's computer. It checks every ten minutes for the existing activity timer's October 19, 2026 03:00 UTC run (October 18 at 22:00 Chicago). User lingering is enabled. The original collection service, timer and wrapper are unchanged. Before that run, the monitor only reads service state. It does not trigger collection, tests, deployment, compaction, backups or source changes.

After the service finishes, `first-v2-collection-monitor.py` opens SQLite in read-only mode and checks the saved binding baseline fingerprint, tracking start, previous observation boundary, format 2 schema, writer/spool state and the runner's existing completion receipt. It reads at most 10,000 observations through the date index, matches the target cycle's distinct attempts and successes, and verifies baseline source/country exclusion. A covering country discovery index independently checks US NEW. The public MCP query then checks the previous and new US UTC days against the saved observations. Partial cycles, index-only results, explicit zero and untracked/null retain their existing meaning. This is a bounded operational check, not a fresh full-history integrity audit or a publisher crawl.

Growth uses matching before/after samples for this activity run, including DB and WAL. Missing or mismatched samples fall back to a clearly labeled cumulative difference from the saved post-migration baseline. Filesystem free space is reported separately. A single cycle does not establish a monthly growth rate.

The owner connected the existing Telegram bot's private conversation. Its token and destination are held in `/home/ubuntu/.config/world-news-audit/telegram-notify.json` with mode 0600 and loaded through systemd credentials. No channel destination is accepted. Oracle sent a setup notification successfully and receipt was verified in Telegram. Four targeted tests cover service timing, observation/baseline checks, public freshness and zero/null semantics, and storage sample matching. The first future scheduled run itself remains pending.

The baseline and bounded result/delivery receipts live under `operations/url-storage-v2-20261018`. Successful Telegram delivery creates `telegram-delivery.json`, prevents another send and disables this one-time timer. While a collection is running, no progress messages are sent. A failed or missing run, verification discrepancy, or public snapshot still stale after ten hours produces an attention notification instead of a completion claim. Temporary public request failures are retried without rerunning collection; delivery errors leave the result available for a later timer attempt. The former app-dependent Codex heartbeat `url` is paused to avoid overlapping follow-ups. This monitor only follows the first format 2 scheduled cycle. General capacity warnings were initially JSON/log reports; the separate [hourly private storage alert](QUALITY-OPERATIONS.md#shared-disk-growth-and-private-early-warnings-october-19-2026) was added on October 19 without repeating collection.
