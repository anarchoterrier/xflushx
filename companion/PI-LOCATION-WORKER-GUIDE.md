# Pi location queue worker — xflushx 1.40.13

This version adds a **manual, durable queue handoff**, not continuous synchronization. Your original Chrome queue and cache remain the source of truth. The Pi processes the exported batch directly against X and saves progress independently of Chrome. Results are imported explicitly. Actual mute actions and follower enrichment still run in Chrome using your current rules and Always allowed exceptions.

No existing server, companion database, cache or queue is replaced. Credentials remain in the private file you already created on the Pi. The developer has not read it.

## 1. Update the existing extension installation

Use the updated files from your existing repository's `extension` directory, or the supplied `xflushx-1.40.13-extension.zip`. **Keep the same directory currently loaded in Chrome.** If installing the ZIP, extract it and copy its contents over that existing directory. Do not remove/reinstall the extension or load a different folder: that could create a separate installation with separate storage.

Open `chrome://extensions`, reload the existing xflushx installation, confirm **1.40.13**, and refresh X. This update does not clear cache or queued accounts. Other companion-branch changes remain included. No Shill Index work is included.

## 2. Export the queue

Open xflushx settings → **Optional local companion server** (the existing companion setup link).

Select your X account. Under **Pi location lookup queue**, click **Export queue to Pi**. Save the download as `xflushx-pi-location-queue.json` in Downloads.

Exporting saves ownership persistently in Chrome. The browser now holds new location requests so it does not duplicate the Pi's work. Your pending jobs are NOT deleted. Existing cached-account rule processing, mute actions and other features remain available when Chrome is running. The export excludes successful cached lookups, Always allowed accounts and your own account. An already-active handoff downloads the same batch again, rather than silently creating a competing batch.

If you cancel or lose the download, export again. To abandon the handoff, first stop the Pi worker, then use **Return lookups to Chrome**.

## 3. Copy the updated public worker files and queue

In Windows PowerShell:

```powershell
$workerBundle = 'C:\Users\felip\Documents\Codex\2026-11-04\i-d-like-to-create-a\outputs\xflushx-pi-location-probe'
scp -r "$workerBundle" donkeykong@192.168.178.56:
scp "$env:USERPROFILE\Downloads\xflushx-pi-location-queue.json" donkeykong@192.168.178.56:
ssh donkeykong@192.168.178.56
```

This updates only the isolated test/worker folder used for your successful Pi probe. The previous `~/xflushx-worker` and `~/xflushx-companion` checkouts and their data are left alone. There is no need to transfer or re-enter authentication. The worker uses `~/.config/xflushx-probe/credentials.json`, which you already created privately.

## 4. Initialize a durable batch on the Pi

Inside the Pi SSH terminal:

```bash
cd ~/xflushx-pi-location-probe
sha256sum -c SHA256SUMS
workerState="$HOME/.local/share/xflushx-location-worker/batch-1"
node companion/location-queue-worker.cjs --init \
  --queue "$HOME/xflushx-pi-location-queue.json" \
  --state "$workerState"
```

All checksums should say OK. Initialization validates and saves the jobs without sending any X requests. The same batch can be initialized again safely. For a different future export, use a different state directory such as `batch-2`; an existing directory rejects a different batch instead of replacing its progress.

## 5. Start processing independently of the SSH window

```bash
nohup node companion/location-queue-worker.cjs --run \
  --state "$workerState" \
  --credentials-file "$HOME/.config/xflushx-probe/credentials.json" \
  --template companion/location-request-template.browser-headers.example.json \
  > "$workerState/worker.log" 2>&1 < /dev/null &
```

You can now close SSH and Chrome. The Pi must remain powered and connected to the internet. This does not install a boot service; after a Pi reboot, run the same command to resume. Never run more than one worker for the same exported batch. The state directory's lock prevents concurrent runs in that directory.

The worker starts with the extension's exported interval (at least five seconds), honors its exported cooldown, reads X's endpoint and daily quota headers, waits when quota is exhausted, honors 429 Retry-After/reset deadlines, and increases the interval by one second after a 429. If X omits a usable 429 deadline, it uses an explicit fallback backoff. Temporary server overload also backs off. These controls do not increase X's quota or bypass limits.

Authentication/authorization failures, endpoint 404, unexpected response formats and network failures pause the batch for investigation. They do not consume the rest of the jobs or mark them all as unavailable. A numeric account ID mismatch becomes a review item, never a successful cached location or proof of account deletion.

Completed verified results are journaled and synced before moving to the next account. Restarting skips completed jobs. If a crash leaves a request's completion uncertain, that account is flagged for review rather than silently re-requested; its original Chrome job remains saved. No rule/mute actions run on the Pi.

## 6. Check progress

Reconnect if necessary:

```powershell
ssh donkeykong@192.168.178.56
```

Then on the Pi:

```bash
cd ~/xflushx-pi-location-probe
workerState="$HOME/.local/share/xflushx-location-worker/batch-1"
node companion/location-queue-worker.cjs --status --state "$workerState"
tail -n 5 "$workerState/worker.log"
```

`completed` should rise and `pending` should fall. `requests` counts reserved attempts, including throttled attempts; it is not the number of unique successful accounts. The output shows quota/cooldown information without authentication. Chrome's cache count changes only when you import results, not while the Pi is processing offline.

If paused after you have corrected its cause (for example refreshing the private credential file locally), start the same run command with `--resume` appended. Resuming never skips a saved cooldown. If an unclean shutdown left a lock, `--recover-lock` only removes it when its recorded process no longer exists; it refuses to displace a live process. Do not delete the journal or state directory to restart work.

## 7. Stop cleanly and export results (partial or complete)

```bash
node companion/location-queue-worker.cjs --stop --state "$workerState"
```

The worker finishes any current request and stops. Allow up to approximately 20 seconds. This does not send signals to unrelated processes. When it has stopped:

```bash
node companion/location-queue-worker.cjs --export-results \
  --state "$workerState" \
  --out "$HOME/xflushx-pi-location-results.json"
```

If the worker is still running, export refuses rather than reading a moving journal. Wait a few seconds and repeat the export command. A completed worker has already stopped and can be exported immediately. Export never changes the saved batch. You may import partial results and later resume the same batch.

In a **Windows PowerShell** window, download the result file:

```powershell
scp donkeykong@192.168.178.56:xflushx-pi-location-results.json "$env:USERPROFILE\Downloads\xflushx-pi-location-results.json"
```

## 8. Import results into Chrome

In the same extension installation, open **Optional local companion server → Pi location lookup queue → Import Pi results** and choose the downloaded file.

The importer validates the saved batch, viewer, account IDs, handles, timestamps and record format before writing. It adds verified known/missing location records, keeps existing successful cache records, and preserves queued jobs for normal rule evaluation. Re-importing is safe. Records with mismatched numeric identity are not imported as locations. No new encounter is recorded for imported/reprocessed accounts.

Keep Chrome signed into the appropriate X account with Automatic muting enabled if you want its existing rules to act on those results. Current rules and Always allowed exceptions apply; the Pi does not carry an old rule snapshot or issue mutes itself. Review items retain their original queue jobs.

Import intentionally keeps Pi ownership active. If there is more work in that same batch, resume it. When finished—or when abandoning the batch—**stop the Pi worker first**, then click **Return lookups to Chrome**. New accounts found after the export remain in Chrome's queue; a future batch exports any still-needed lookups.

## Sharing diagnostics

Only share the worker's count/status JSON if troubleshooting is needed. Queue/result files contain handles and numeric IDs, although they contain no authentication. Do not paste or attach your populated credential file. The developer will not inspect it.
