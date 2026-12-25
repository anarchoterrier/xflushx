# Pi companion: automatic execution and synchronization (1.41.0)

Full Chrome mode remains the default. In Pi companion mode, Chrome loads only account detection and cached location tags; the Pi owns lookups, rules, mutes/unmutes, discovery and follower processing. There are no routine file transfers.

## Upgrade an existing installation

1. Pause the old location and discovery/follower workers in the Pi dashboard and wait for current requests to finish.
2. Use **Update companion → Install a downloaded ZIP instead** with the matching companion update ZIP. Let the server reload and confirm version 1.41.0. GitHub updates require that version to have been published first.
3. Replace application files in the existing Chrome extension folder and Reload that same installation. Do not uninstall, clear storage or load a second copy from another directory. Refresh X.
4. Open Chrome settings → **Optional local companion server → Where xflushx runs**. Select the X account, enter the private Pi address and its companion access token, and click **Use Pi companion mode**. Grant access to that Pi address.
5. Keep Chrome running through the first automatic setup. It transfers current rules, cache, exceptions, pending work and public request templates, while the Pi adopts saved batches/journals without rewriting them. A one-time `processing/before-pi-mode.sqlite` backup is made before the first setup import.
6. Wait for Connected and a recent sync time, then refresh X once more to load the lightweight runtime. Catching up means remaining Pi facts are being copied incrementally.

The settings panel can close after connection. Chrome must run to detect accounts from browsing and receive updates; the Pi continues its own queues while Chrome is closed. Submissions remain in a durable local outbox during outages. Sync normally wakes every 30 seconds; Chrome suspension or sleep can delay it. Existing good/newer cache facts are retained. The companion access token is stored in extension-local storage; X authentication is never copied by this connection.

## Daily operation

- Main Lookup status Pause/Resume/Stop controls the whole Pi engine and preserves queues.
- Reply discovery's options can be changed with **Apply worker options**. Disable discovery to let location processing catch up; the location/mute engine keeps running. Existing follower counts are reused.
- The Pi dashboard uses live Pi records. Advanced tools contains **Pi mute rules**, restoration preview and Always allowed controls. Rule changes automatically synchronize back to Chrome and re-evaluate cached facts without new location requests.
- On a muted-account detail list, **Unmute & always allow** creates a persistent exception. Bulk rule-change restoration only targets confirmed tool mutes outside the current rules and does not create exceptions, matching full Chrome mode.
- Learned public discovery templates sync from Chrome automatically. X's private session values remain in the existing local Pi credential file. Its full Cookie header must contain a `twid` value matching the selected signed-in X account; the file's first two probe-target values are not the viewer ID.
- If authentication changes, pause, edit the credential file locally and resume. Never paste those values into chat.

## Change back to full Chrome mode

With the Pi reachable, select **Use full Chrome mode** in Chrome companion setup. It pauses Pi processing, transfers final facts plus pending discovery, follower and unmute work/checkpoints and cooldown deadlines, then releases ownership before Chrome can resume requests. A request still finishing may require waiting a few seconds and retrying. An uncertain mute must be reconciled first. Refresh X after switching. Switching back to Pi includes newer Chrome data. No automatic offline fallback runs both engines at once.

## Older manual handoff tools

The documentation below describes the retained file-based tools. They are for backups, diagnostics and older deployments, not the normal 1.41.0 automatic workflow.

# Pi companion: location queue controls

## What changes

Routine location-worker operation now takes place in the companion web app:

- **Import queue** uploads the JSON exported from the existing Chrome extension. No SCP command is needed for routine queue transfers.
- **Start / Pause / Resume / Stop** operate the local Node worker. Pause and Stop both preserve all jobs and results. Neither returns ownership to Chrome automatically.
- Cards show completed, pending, review and request-attempt counts; a progress bar shows the processed share of the batch.
- Request target, next request time, X quota/reset and last completion are shown separately. Normal five-second pacing is labelled Running; a quota exhaustion or longer cooldown is labelled Waiting for quota / cooldown.
- **Download results** prepares a partial or completed result file for import into the same Chrome extension installation. Pause or stop first; the button stays disabled while a worker is running/stopping.
- **Load latest review details** shows up to 50 recent review entries, with handles and fixed explanations. It runs only when requested.

## Your existing running batch

Leave the current CLI worker running. The app recognizes `~/.local/share/xflushx-location-worker/batch-1` and its saved lock/checkpoints. It does not initialize another batch or restart it. The same code also recognizes later batches created by the CLI.

The companion server must run as the same Pi user who owns the existing state and credentials, or have its trusted startup configuration point to those same existing paths. Defaults for donkeykong are:

- State root: `/home/donkeykong/.local/share/xflushx-location-worker`
- Credential file: `/home/donkeykong/.config/xflushx-probe/credentials.json`

The credential file stays on the Pi. The dashboard neither reads its contents into the browser nor offers a credential-upload form. The controller checks only whether the file exists; the Node worker reads it locally when started.

## One-time app update

Public update files are prepared in:

`C:\Users\felip\Documents\Codex\2026-11-04\i-d-like-to-create-a\outputs\xflushx-companion-controls`

Copy the public `companion` and `extension` subfolders into the root of your **existing companion installation**. Preserve its `.git`, SQLite database, access token configuration, private credential file and worker-state directory. Do not copy a populated credential file. The updater does not require the contents of that file.

If your existing companion checkout is `~/xflushx-companion`, use **Windows PowerShell**:

```powershell
$companionUpdate = 'C:\Users\felip\Documents\Codex\2026-11-04\i-d-like-to-create-a\outputs\xflushx-companion-controls'
scp -r "$companionUpdate\companion" "$companionUpdate\extension" donkeykong@192.168.178.56:xflushx-companion/
```

If it is installed elsewhere, change only that destination to its actual companion checkout. The `extension` subfolder here contains the worker's shared parser/model and the existing dashboard rendering scripts. It does not modify your PC's loaded extension.

Restart **the existing Python companion server** using its existing startup/service configuration, retaining its current `--db` path, bind address/port and `XFLUSHX_TOKEN`. Do not stop or restart the Node location worker for this update. Do not initialize a new database or change AdGuard services. The Python server update leaves running Node workers alone and adopts their existing state when it comes back.

If the companion is not yet running, the existing README startup steps still apply. The new server optionally accepts `--worker-state-root`, `--worker-credentials` and `--worker-node` at startup for local deployment configuration. These paths/commands cannot be changed through the web API. Node must be available to the server user; all required Node modules are built into Node.

Open your existing companion URL (typically `http://192.168.178.56:8765`) and refresh the page. Enter the **existing companion access token**, not an X cookie. The new **Location lookup queue** panel should show `batch-1`, its completed/pending totals and Running. Keep all private tokens local; do not send them in chat.

This controls update works with the existing Chrome 1.40.13 queue export/import format. Updating or reinstalling Chrome is not required just to use these controls.

## Use the controls

1. **Connect** with your companion access token.
2. If a batch is already present, select it. A running batch appears automatically; do not import a second copy into another state directory.
3. For a future batch, export it from Chrome's companion setup page, then choose that downloaded JSON in **Import queue**. Import does not start X requests.
4. Click **Start**. The worker continues if the page or SSH closes. The app does not create an operating-system startup service.
5. Progress refreshes every three seconds while the page is visible. This reads small checkpoint files, not the full queue/journal or share canvas. The app's other dashboard designs remain unchanged.
6. Click **Pause** for a temporary break, or **Stop** to end the current run. Both finish any current request before stopping. Allow approximately 20 seconds; button states show Pausing/Stopping until the lock is released.
7. Click **Download results**, then import that file in Chrome's companion setup page. Current Chrome rules and Always allowed exceptions still determine mute actions.
8. Resume the batch later if needed. When finishing or abandoning it, stop the Pi first and then use Chrome's **Return lookups to Chrome** button. Stop on the Pi does not release Chrome's ownership guard itself.

## Errors and cooldowns

- Quota/cooldown waiting resumes automatically and uses the existing persistent rate-limit logic. Resume does not skip an unexpired cooldown.
- Authentication/403/404 or unexpected responses pause the queue. The UI explains the fixed error category. The remaining jobs and successful records are retained.
- If a process exited unexpectedly, **Resume** uses the saved journal and the existing stale-lock recovery. It never displaces a live process. A truly interrupted request becomes a review item rather than an automatic duplicate lookup.
- Downloads are disabled while a worker is running. This replaces the earlier generic export error with an explicit instruction to pause/stop and wait.
- No deletion, cache-clearing, arbitrary shell command or credential-editing API is added.

All changes are local and unpublished. Only dummy credentials and synthetic/local test servers were used during development. Your live credential file and Pi state have not been read or changed by the developer.

## Lookup-response diagnostic (1.40.15)

Use **Copy lookup diagnostic** when a batch pauses. It reads the saved checkpoint and the last journal account without contacting X. It includes the public account ID/handle, counts, HTTP status, fixed parser category and bounded response-shape flags when available. It excludes credentials, raw response bodies, API error messages and arbitrary server strings. On a private-LAN HTTP page where clipboard access is unavailable, the selected diagnostic text is shown for manual copying.

Older checkpoints identify the last account but cannot recover an HTTP response that was never saved. After updating the public files and restarting only the Python companion service, one explicit Resume can capture the next response if the problem recurs. Successful records and pending jobs are not reset. Unknown/missing user objects still pause safely; they are never automatically converted into no-location results.

## Missing user result handling (1.40.16)

For the specifically observed HTTP200 JSON shape with data present but no user_result_by_screen_name container, no API error codes and no user result, the worker records an identity-verification review item and continues. It does not create a no-location cache result or infer deletion. The review detail says X did not return a user profile. The original Chrome queue entry stays saved. Existing Chrome result import remains compatible.

On Resume, an exact already-saved paused failure is converted to review only when its job identity matches the last deferred journal entry. That conversion needs no additional X request. Other unexpected responses still pause normally. If three consecutive requests return the missing-user shape without a verified profile response, the third remains pending and the batch pauses for broader API diagnosis. The counter persists across normal restart/resume; a verified response resets it. All existing quota/cooldown controls remain active.


## Companion dashboard and Pi collectors (1.40.17)

The companion now has Lookup status, Dashboard, Reply discovery, Share activity, and Advanced tools & options tabs. The access-token form disappears after connection; it returns on a fresh page load, explicit disconnect, or rejected/expired companion token. A temporary network outage retains the token in memory and shows an interrupted connection. It is not necessary to display it during healthy processing.

Location progress and countdowns come from the Pi checkpoint. The six cards show queued accounts and estimated time, merged cached outcomes, actual 15-minute/hour location completions, request interval/next request, quota/reset, and Pi follower jobs. The ETA is an estimate based on measured progress and advertised quota; new arrivals, cooldowns and outages can extend it. Existing workers need one clean Pause/Resume after updating to collect the new rolling progress buckets.

The Dashboard reuses the extension map/callouts, adds a location Pareto chart, date filters with immediate country breakdowns, lookup outcomes, and four insight cards. Mute charts remain explicitly based on your latest Chrome snapshot: the Pi does not perform mute actions. Account drilldowns use the separate processing setup, which contains public account identities. Imports and saved-batch selection are in Advanced tools & options.

### Update without losing the running batch

1. In the existing companion, click Pause and wait until it has stopped. This saves the current location batch; do not delete, re-import, or recreate it.
2. Copy the updated public companion and extension folders from the bundle to /home/donkeykong/xflushx-companion. Keep the existing SQLite database, service configuration, credential file, and ~/.local/share/xflushx-location-worker directories.
3. Restart only the Python web service: sudo systemctl restart xflushx-companion.service. Refresh the browser, reconnect, and Resume the existing location batch. No reboot or AdGuard changes are needed.
4. Update the files in the same Chrome extension installation, click Reload on chrome://extensions, and refresh X. Do not remove/reinstall the extension: that would erase its local data.

### Enable Pi reply discovery and followers

1. In Chrome, open xflushx's companion setup page. Download a fresh snapshot JSON for the new Dashboard. Also click Export Pi processing setup. This exports cached locations, current mute sources and exceptions, missing follower jobs, saved discovery tasks/ancestry, and learned public request templates. It contains no X cookies or authorization headers. Original Chrome jobs/cache stay saved; Chrome discovery/follower requests pause while this handoff is active.
2. In the Pi companion, open Advanced tools & options. Import the fresh dashboard snapshot and Pi processing setup. Import alone makes no X requests. The existing private credential file on the Pi is reused locally and is never uploaded to the companion browser or ChatGPT.
3. Open Reply discovery. Leave Scan reply accounts and Populate missing follower counts checked, then click Start processing. These are real independent Pi-side collectors and continue when Chrome and the companion page close. Account posts and Post replies must have learned templates marked ready. If they are missing, browse an account's posts and a thread in Chrome, then pause Pi processing and export/import updated setup.
4. The follower collector verifies the numeric ID and reuses existing or passively returned counts. If X changes its profile route and returns 404, pause processing and supply only a successful UserByScreenName Request URL in Advanced tools & options. Never paste headers/cookies into that form. Each operation has separate persistent quota/cooldown gates; shared advertised cooldowns also hold location requests. No alternate routes or repeated identity guesses are attempted.
5. Discovery follows verified reply ancestry and pagination without a fixed ten-page cap. Previously cached accounts, allowed/own accounts, repeated cursors, and existing location-batch IDs are deduplicated. New authors remain in durable staging. To create their location work on the Pi, pause the current location worker, then click Queue discovered accounts. This creates a separate batch (up to 5,000 authors per handoff), retains earlier batches, and does not rewrite the running batch. Start the new batch under Lookup status; switch saved batches under Advanced when needed.
6. Download discoveries & follower results and import them in Chrome's companion setup page. These results also include verified Pi locations for those discovered authors. Import preserves newer/good cached locations, merges newer follower counts, records actual discovery provenance, and submits eligible accounts for normal Chrome rule processing. Re-importing does not invent new encounters or repeat jobs. Download/import ordinary location results separately for the original location batch.
7. Refresh the Chrome dashboard snapshot after Chrome applies mute actions if you want the Pi's mute charts to reflect those changes. The companion does not claim that a discovered account has been muted before Chrome confirms it.
8. To return processing to Chrome, first Stop Pi processing and wait for it to finish, then click Return discovery and followers to Chrome. Location ownership has its own separate return button.

The Pi collectors were verified with synthetic API responses and local test servers. Your live credential file and Pi data have not been accessed during this development. Validate increasing completion counts on your Pi after deployment before leaving the new collectors unattended.


## Dashboard updates (1.40.18)

Once 1.40.18 is installed, an Update companion button appears beside Disconnect while connected. Click it, choose the companion update ZIP from your PC, and select Install update. No SCP or SSH command is needed for subsequent updates. The ZIP is sent only to your companion server; no X session values are part of the update request. This is a local bundle installer, not an automatic GitHub downloader.

The installer accepts only the fixed application-file set, checks the package manifest and file hashes, validates Python/JavaScript syntax and server imports, and backs up the replaced application files under .companion-updates. An installation write failure restores the files already replaced. Hashes detect corruption; install only companion ZIPs obtained from a source you trust. The database, credentials and worker-state directories are never update targets. The Chrome extension is not replaced by this button.

The Python web process reloads automatically without sudo or restarting the systemd service. Already-running workers continue with their loaded code and saved queues. Pause/Resume them later to load new worker code when a release changes it. You may need to reconnect to the dashboard after it refreshes. If the web page stays unavailable, check the existing companion service; its startup configuration is unchanged.

Installing this version for the first time still requires copying the public companion and extension folders and restarting the Python service once. After that, use the button. Companion ZIPs older than 1.40.18 do not have the required update manifest.

The location chart now has one combined list of countries and broad reported regions (marked Region:). It uses each account's reported location once and does not add country counts into region counts. Tooltip rows show the count, category share and cumulative share with values aligned on the right.


## Large setup imports and connection status (1.40.19)

Processing setup imports now run in a background SQLite transaction. After uploading the file, the request returns a job ID; the browser polls a small authenticated status endpoint every two seconds. There is no 15-second deadline for processing the records. Uploads allow up to 120 seconds and setup files retain the 32 MiB limit.

A progress card directly under Import processing setup shows the current phase (cached locations, follower counts, mute sources, saved tasks or reply relationships), processed/total records for that phase, elapsed seconds, and a clear completion/failure message. Progress is phase-specific rather than a misleading overall percentage. Refreshing or reopening the page reconnects to the saved job status. A failed import rolls back the database transaction; the original Chrome cache and Pi location queues remain saved.

Connection failures appear in a fixed, prominent banner with Retry connection, plus a message beside the import progress when relevant. A connection error is not proof that the import stopped. Do not repeatedly submit a file while its import may still be running. Other mutating actions are held until the import completes. A follower-task index speeds repeated cached-profile merges.

Before installing this release, let any currently running legacy import finish. If 1.40.18 is already installed, use Update companion and choose the 1.40.19 companion ZIP. Otherwise use the one-time file-copy/service-restart method. Do not remove the extension or recreate a location batch.


## Remembered login and compact location columns (1.40.20)

Remember this browser is checked on the companion login form. Enter the companion access token once after installing this release and connect. After the server accepts it, the token is saved in this browser's storage for this companion origin and used to reconnect after refreshes, browser restarts and companion updates. It is not an X cookie and no X session values are saved in the companion browser. Temporary outages retain it; rejected tokens and Disconnect remove it. Disconnect in one tab also signs out other open tabs on this origin without stopping Pi workers. Uncheck the option for a login that lasts only in the current tab. If storage is unavailable, the page connects for the current tab and reports that it could not save the login.

The location column chart uses the same two-letter country codes and three-letter region conventions as xflushx's inline tags (including SHT). Full location names remain in tooltips and account drilldowns. An em dash represents unavailable location and a question mark represents an unmapped label. Column capacity follows available width, with roughly 20 named locations plus Other at 1200 pixels and 10 plus Other at 680 pixels. Counts and cumulative/category share still use the same exact location categories, without rolling countries into regions.


## Sign-in layout (1.40.21)

The companion login is now a compact single-column card: a full-width token field, Remember this browser with a short explanation, and a full-width primary Connect button. Spacing and typography adapt to narrow screens and the existing light/dark theme. Remembered login, Disconnect, token validation and worker behavior are unchanged.


## Clear import choices and source-based lookup priority (1.40.22)

Advanced tools & options now starts with three purpose-labelled import cards. Dashboard snapshot expects xflushx-companion-snapshot.json, exported with Download snapshot JSON in Chrome; it populates the map, location/date charts and share activity. Discovery and follower setup expects xflushx-pi-processing-setup.json, exported with Export Pi processing setup; it imports cached facts and saved discovery work. Location lookup queue expects xflushx-pi-location-queue.json, exported with Export queue to Pi; it transfers pending location jobs. Existing location batches should be resumed rather than imported again.

The browser checks file contents before sending an import and explains the correct destination for a mismatched file. Renamed or numbered downloads still work. Definite validation/server failures stop the progress indicator and unlock the form immediately. Old completed jobs no longer overwrite the current error. An interrupted upload checks for a newly created job before claiming success. The empty date chart now has a full-width explanation and a shortcut to Dashboard snapshot.

Reply-author location lookups on the Pi now prioritize authors discovered under a source that matches an explicit location mute rule over authors from no-location sources. This is scheduling metadata only: it never guesses the reply author's location and never changes mute rules or exceptions. The priority considers Account based in, enabled Connected via rules, explicit include-countries choices and a recorded source location when available. Warning-only and no-location mute policies do not create an explicit-location priority. Multiple proven sources retain the higher priority. Normal ordering is retained within each tier.

To activate priority, update both the companion and the same existing Chrome extension installation to 1.40.22. Do not remove/reinstall the extension. Pause Pi discovery/follower processing, export a fresh Pi processing setup from Chrome, and import it on the Pi. This refreshes metadata without deleting existing cache, tasks or location batches. Then Resume processing. Pause and Resume the location worker once after the import to load the priority metadata. Existing batches are not rewritten; completed/reviewed jobs remain skipped. New discovery batches are also created in priority order. Original queued reply authors can be prioritized when their saved source provenance is available; absent or ambiguous provenance is left at normal priority rather than guessed. Priorities reflect the Chrome rules at the last setup export; refresh the setup after changing those rules.


## Direct GitHub updates and chart snapshot coverage (1.40.23)

Update companion now checks published public releases from anarchoterrier/xflushx when the dialog opens. If a newer stable companion ZIP is available, Download and install fetches it directly on the Pi and uses the existing validated, backed-up installer. No manual download/upload is required for subsequent published updates. The download runs in a background thread; the browser polls small local status responses. The web server then reloads in place. No GitHub token is required for public releases, and no companion token, X cookies, authorization headers or credential-file contents are sent to GitHub.

Only stable, non-draft releases with an uploaded asset named xflushx-companion-VERSION.zip are considered. Chrome extension ZIPs and branch source archives are ignored. Version/size/available asset digest, ZIP manifest and application-file checks must all pass before replacement. HTTPS redirects are limited to GitHub release-download hosts. The manual ZIP form remains under Install a downloaded ZIP instead. The updater does not publish releases or install development-branch files.

This feature needs one installation of 1.40.23 through the existing manual ZIP installer. Future compatible bundles must be published as GitHub release assets before the checker can find them. These local development builds have not been published by this change. A release asset can be prepared from the matching generated companion ZIP; keep its versioned filename and included update manifest.

The date chart now displays the snapshot cutoff time directly beside its count summary. A calendar date starting after the snapshot cutoff is shown as not captured rather than as an observed zero, and clicking it opens the dashboard-snapshot importer. A snapshot captured today can legitimately contain zero mutes for today; validating that requires comparing the snapshot's aggregate timestamps/counts with Chrome's current confirmed mute records. Pi lookup completions are not mute events. Chrome performs actual mute actions after results import and rule processing; the companion mute charts update after a fresh Chrome snapshot is imported or synced.
