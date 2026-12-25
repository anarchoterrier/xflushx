# xflushx companion (experimental)

Version **1.41.0** supports standalone Pi account processing with a lightweight Chrome companion. The Python server stores durable queues and policy in SQLite; one Node worker performs ID-verified location, follower, discovery and mute/unmute requests using the local private credential file. The Pi dashboard uses its live records rather than requiring Chrome snapshot imports. Full Chrome mode remains available for users without a Pi.

Automatic two-way sync uses a persistent Chrome outbox and a paginated Pi change feed. No X cookies, CSRF values or Authorization headers are transferred from Chrome. The existing private Pi credential file is read only by its Node worker. Its `twid` cookie must identify the X account selected for processing; the test target ID at the top of the file is not the signed-in viewer ID. Browser cosmetic/media features run in full Chrome mode; Pi mode keeps only discovery of visible accounts and cached location tags in Chrome.

See [the 1.41.0 update guide](GUI-WORKER-GUIDE.md) before upgrading an existing deployment. Pause workers before updating. Existing saved batches and journals are adopted without rewriting them; SQLite changes are additive, and a one-time `processing/before-pi-mode.sqlite` safety backup is taken before the first automatic setup import. Do not start the old standalone batch CLI alongside Pi execution mode. The URL inbox remains a separate manual inbox.

## Legacy file-based setup

The commands and manual import/export instructions below remain available for older installations. They are not required for routine Pi companion mode synchronization.

## Run locally first
From the repository root, on Raspberry Pi OS or another Linux host:

```sh
mkdir -p ~/.local/share/xflushx
chmod 700 ~/.local/share/xflushx
export XFLUSHX_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
printf '%s\n' "$XFLUSHX_TOKEN"
python3 companion/server.py --db ~/.local/share/xflushx/companion.sqlite
```

Open http://127.0.0.1:8765 and enter the generated token. For a trusted private LAN, stop the server and run the same command with `--bind YOUR_PI_LAN_IP`; use that IP in the desktop and iPad browsers. Never port-forward the service; use a trusted VPN or HTTPS reverse proxy for encrypted traffic. Plain HTTP does not protect the token or rules from LAN eavesdropping. Keep the token secret; use a new one if compromised. Use a reserved Pi IP and verify port 8765 is unused. It does not use or change AdGuard ports. No automatic startup is configured yet.

Reload the unpacked extension from this branch in Chrome (use the same installation, do not remove it). Refresh X tabs. Open Settings → Optional local companion server, select the X account, and download the snapshot JSON. Open the dashboard, enter the token and import that JSON. This deliberately requires no new extension host permissions. Automatic publishing is optional with the local configuration described below. Only one selected account's latest snapshot is retained; the server does not know the viewer ID. Dashboard and activity totals reflect the last publication and the original extension model, not live X data. Rules are a read-only list and key settings, not an editable copy.

For an iOS Shortcut, accept URLs and text in the share sheet, then use Get Contents of URL with POST to `http://YOUR_PI_LAN_IP:8765/api/inbox`, JSON body `{"url": Shortcut Input}` (extract the X URL first for text input), and Authorization header `Bearer YOUR_TOKEN`. Keep the token private; do not share the configured Shortcut. Or paste a link into the dashboard. Only canonical profile and status links are accepted; duplicates are ignored; review or delete reviewed entries from the dashboard. The inbox displays up to 200 latest entries, with unreviewed first. Manually open submitted URLs in desktop Chrome; nothing is sent to X automatically.

## Optional five-minute sync (local builds)
The distributed manifest remains unchanged. On the desktop clone, run `node companion/configure-local-sync.cjs PRIVATE_IPV4` from the repository root, replacing PRIVATE_IPV4 with your reserved Pi address. This local-only manifest edit declares exactly one optional HTTP host permission, never a wildcard host. Do not commit the generated edit. Use the same previously loaded extension directory. Reload the existing unpacked extension from chrome://extensions (do not remove and reinstall it); refresh X tabs. The setup page displays the configured server at port 8765. Select the viewer, enter the existing companion access token and click Start sync. Accept Chrome's permission prompt for that specific host. The server receives a snapshot immediately and every five minutes while the setup tab remains open and awake. Browser tab throttling may delay updates. Sync now sends an immediate snapshot. Stop sync or close the tab to stop publishing; the token is not saved. The optional host grant remains until revoked in Chrome's extension site access controls. Chrome host permissions cover the selected host, while the implementation pins requests to port 8765 and /api/snapshot, rejects redirects, and omits cookies. HTTP is unencrypted; use a trusted private network only and never port-forward the service. Manual import/export still works without this local configuration. Before updating the clone, restore only the locally generated manifest change (inspect the diff first), then re-run configuration after updating. No Pi update is needed for five-minute sync.

## Data and resource limits
SQLite stores only a bounded, validated aggregate snapshot and manually submitted profile/post URLs and review timestamps. The extension does not send its storage dump, target IDs, handles or cookies as part of snapshots. Rule and location labels may be personal; keep the server private. The companion login can be remembered in this browser using Remember this browser, or kept only in the current tab by unchecking it. Disconnect clears the remembered login; no secret is hardcoded. Manual export requires no additional Chrome host permission; automatic sync requires explicit optional permission for the chosen private host. No remote requests are issued by the server.

Stop the service before copying its SQLite file to a private NAS backup. Test memory and storage headroom before configuring persistent startup. Run `python3 -m unittest discover -s companion -p 'test_*.py'` and `node tests/test-companion-model.cjs` to validate the phase-one implementation.

## Diagnose Pi-to-X connectivity

From the repository root on the Pi, run:

```sh
python3 companion/diagnose_x.py --timeout 5 > xflushx-connectivity.json
```

The read-only report checks DNS, a direct IPv4/IPv6 TLS connection (where available), and an unauthenticated HTTPS response for x.com and api.x.com. example.com is a control for general outbound HTTPS. It uses no X cookies or credentials, follows no redirects and keeps certificate/hostname verification enabled. At most one address per family per host is tested; each DNS/connect/read stage has the selected timeout. It prints no resolved IPs, response headers, account data or proxy values, and makes no configuration changes. Proxy presence is recorded as a boolean; probes are direct, so a proxy-only network can fail these probes even when a configured application works.

An HTTP 401, 403, 404 or 429 shows that an HTTP server was reached; it does not demonstrate that an authenticated API operation is available. The report distinguishes DNS failures, TCP/TLS timeouts, certificate failures and IPv4/IPv6 differences. Share this JSON to diagnose the actual Pi route. A desktop run cannot validate the Pi network, and the optional location batch worker must be initialized and started explicitly.

The diagnostic deliberately requests only `/`, not AboutAccountQuery or another authenticated endpoint. A 404 from `https://api.x.com/` is therefore a successful connectivity check, not a failed location lookup. When both X hosts resolve and verified TLS reaches HTTP, investigate the actual failing operation, route template, response status and authentication separately. This diagnostic does not establish that an authenticated request will succeed.

## Single-account standalone location probe

`worker-location-probe.cjs` is an isolated, operator-run experiment, not a background worker. It shares the current extension location parser and numeric-ID checks but cannot mutate extension data, enqueue work, or mute accounts. Do not switch to or merge the old standalone branch to use it. The newer companion branch remains the working tree.

The observed successful browser request uses `https://api.x.com/graphql/DKYmDejxjofl1MTJnJgFfQ/AboutAccountQuery` with the logged-in Relay variable. The old probe used `https://x.com/i/api/graphql/zUnx-DLN9dkwOkNhTLySjg/AboutAccountQuery` and only screenName. `location-request-template.example.json` records the new host/path/query and boolean flag, without the sample account handle or any credentials. This format change is a candidate explanation for the old HTTP404; only a successful live test verifies direct authenticated access.

Run the offline checks first:

```sh
node companion/worker-location-probe.cjs --self-test
node tests/test-worker-location-probe.cjs
```

For one live test, run `bash companion/run-location-probe.sh` locally on the Pi (or over interactive SSH). It privately prompts for the handle, expected numeric account ID, auth_token and ct0. Session values pass through standard input, not command arguments or files; they are not saved or printed. Use only a session you control and do not send its values in chat. The request uses the supplied read-only template, verified HTTPS, no redirects and a 15-second timeout. There is no retry or alternate-route probing after a failure. The helper is independent of the snapshot server.

The result distinguishes HTTP failures, network/timeouts, response size/format, GraphQL numeric error codes and numeric identity mismatch. Reported request metadata contains only the host, path and parameter names. HTTP404 alone still does not establish authentication success or account deletion. On success, identityVerified must be true before trusting the location result.

If X changes the request again, copy only a successful AboutAccountQuery Request URL in browser Network tools; never use Copy as cURL or export headers/cookies. Save a cleaned template with `node companion/worker-location-probe.cjs --capture-template < request-url.txt > location-request-template.json`, then use `--live --template location-request-template.json` with the same private stdin prompts. Only HTTPS X origins and AboutAccountQuery paths are accepted; unrecognized URL parameters, string-valued flags and duplicate fields are rejected. The sample handle is removed, and each live request substitutes the operator-selected handle.

### HTTP401 / code 32 follow-up

HTTP401 with code 32 identifies authentication rejection, not a location parser or numeric-ID failure. A matching request URL does not establish that the application Authorization and browser session context match. The probe does not infer a specific cause from that code.

`run-browser-location-probe.sh` prompts privately for the target identity and the Authorization, Cookie and x-csrf-token values from one successful browser request (Headers → Request Headers). Keep that browser session signed in. Paste only into the local terminal, never chat. It validates auth_token and ct0 within the operator-supplied Cookie header, rejects duplicate or missing session cookies, and rejects a CSRF header that differs from ct0 before any network request. No cookie fields are dropped in browser-request mode. No URL decoding is performed: leave Show URL-decoded unchecked when copying stored cookie values; Request Headers avoids that ambiguity entirely.

The runner first performs `--check-browser-auth`, an offline check with requestCount 0. Its summary reports whether the application Authorization matches the extension’s existing built-in application header without printing either value. If local validation succeeds, it makes one read-only AboutAccountQuery using the explicitly supplied application Authorization and session cookies. Raw values never enter command-line arguments or files; the full Cookie header is forwarded unchanged in this explicit browser-request mode, and no browser-verification or transaction signatures are generated. The report states cookieForwarding: full-browser-header; header contents remain private and transient. Failure stops the runner. A successful live response with identityVerified true remains required before enabling any standalone background processing.

The full-cookie correction removes a known difference in the earlier probe, which accepted a complete Cookie header but sent only auth_token and ct0. It is not proof of the cause of an empty HTTP404. Establish a successful browser AboutAccountQuery for the same target before another controlled Pi comparison; a successful UserByScreenName alone is not that baseline.

### Isolate Windows Node from Pi-specific behavior

When the successful browser request and Pi probe use the same target, URL and full cookie header but Pi still returns an empty HTTP404, do not infer authentication success or keep retrying the Pi. A single comparison on the Windows host separates Node/client-request differences from Pi-specific environment differences. Use `node companion/worker-location-probe.cjs --interactive --template companion/location-request-template.example.json` from a local terminal. This uses the same transport and validation as --live; only input collection changes. It prompts privately for the three browser header values, disables input history, restores terminal state and flushes its sanitized JSON before exiting. It makes one read-only request and retains no credentials. Cancel or invalid input sends no request. If Node fails on both hosts while the browser succeeds, inspect ordinary request/client differences or use a normally authenticated supported browser; do not conclude the Pi network is broken or generate browser-verification signatures.

If Node interactive prompting stops during read-input before any request, the failure is local to prompt setup. Local errors now report a sanitized category, error type, stage and local module line numbers without error messages, file paths or private values. A native PowerShell clipboard-to-stdin workflow can use the existing --check-browser-auth and --live --browser-auth modes without Node prompts: acknowledge each clipboard read with Read-Host, read the full text using Get-Clipboard -Raw, validate the three headers offline, then feed the five input lines to the probe. Do not type credentials into command arguments, shorten values or change execution policy. The clipboard path has been tested offline with a header longer than 3,000 characters to avoid line-input truncation.

### Standard HTTP-header comparison

The observed successful browser request also sends Content-Type: application/json, Origin: https://x.com, a first-party root Referer, and X-Twitter-Client-Language: en. The example recipe now includes those observed ordinary headers; the probe reports their names as standardHeaderNames and does not change the URL or authentication values. Native-transport tests verify they reach the wire without sending external requests. This is a controlled comparison, not proof of the cause of the earlier HTTP404. The baseline recipe uses these four non-secret header settings, with first-party root origins/referrers and a bounded language/MIME format. It cannot contain private authentication headers, browser transaction identifiers or arbitrary unrecognized headers. Capturing a new request URL alone does not capture these separate header settings.

### Explicit standard HTTP/2 comparison

`--http2` selects the built-in Node HTTP/2 client for one AboutAccountQuery. It is an explicit comparison option, not an automatic retry or fallback. A connection-only check negotiated h2 with api.x.com and verified its certificate; no account query or authentication was sent in that check. No authenticated success is inferred from negotiation. The adapter uses default Node protocol behavior, honest Node identification, verified TLS, the same observed URL/ordinary headers/cookies, sensitive-header compression flags and bounded gzip/Brotli/deflate decoding. It does not imitate browser TLS fingerprints or create browser transaction identifiers. Both compressed and decoded responses are limited to 512 KiB. Cancellation and a 15-second deadline close the stream/session.

For the existing private stdin mode, append `--http2` to `--live --template companion/location-request-template.example.json --browser-auth`. The JSON reports transport: node-http2. The default node-fetch mode remains available for baseline comparison. Test coverage uses a local synthetic HTTP/2 server, not real X accounts. Standalone access remains unverified until a live response passes the numeric ID check.

### Operator-owned local credential file

As an alternative to clipboard/stdin prompts, copy credentials.example.json to a local folder outside the repository, such as %LOCALAPPDATA%/xflushx-probe/xflushx-credentials.json. Edit only that private copy in a local editor, preserving the JSON field names. Keep the full Authorization (including Bearer), full Cookie and x-csrf-token values from the same successful browser request; do not URL-decode them. Save as UTF-8. Never upload the populated file or inspect it through chat tools. The file is plaintext and remains on disk until the operator removes it. The example contains placeholders only.

Run the offline validator first (zero network requests):

```sh
node companion/worker-location-probe.cjs --check-credentials-file --credentials-file PATH_TO_PRIVATE_JSON
```

Then explicitly request a single live test:

```sh
node companion/worker-location-probe.cjs --live --credentials-file PATH_TO_PRIVATE_JSON --template companion/location-request-template.example.json --http2
```

Only the local Node process reads the file. The offline check reports booleans, not file contents. The live mode sends authentication directly to the selected HTTPS X endpoint, with no redirects, retries, or telemetry. JSON/file errors are sanitized; no credential values or file paths are printed. Numeric target identity and CSRF consistency are checked locally before a live request. This input alternative does not establish a fix for the existing standalone HTTP404.

### Observed language and User-Agent comparison

The operator confirmed Accept: */*, X-Twitter-Active-User: yes and X-Twitter-Auth-Type: OAuth2Session already match. The separate location-request-template.browser-headers.example.json additionally supplies the observed Accept-Language and User-Agent strings. Use this template explicitly to compare those two ordinary HTTP fields without changing the original baseline. Header settings remain bounded, reject control characters and cannot include credentials or transaction identifiers. Supplying a User-Agent string does not turn Node into Chrome; TLS, browser metadata and session context are not made identical. Local HTTP/1.1 and HTTP/2 fixture tests verify the two fields reach the server; no authenticated success is inferred. No credential file was inspected or live request made during implementation.

## Durable Pi location queue handoff (1.40.13)

See [Pi location worker guide](PI-LOCATION-WORKER-GUIDE.md) for export, isolated deployment, background execution, stopping/resuming, result import and returning ownership. This adds an optional location-only worker; the Python dashboard server and its SQLite data are unchanged. The successful browser and Pi single-account tests both returned HTTP200 with numeric identity verified using the observed language/User-Agent template. A successful single-account test does not imply that quotas or session expiry disappear.

## Dashboard worker controls (1.40.14)

Use the new Location lookup queue panel to upload an exported queue, start/pause/resume/stop processing, view progress and X quota/cooldowns, load review details, and download results. An existing CLI batch under the configured state root is adopted without replacing its files or starting another worker. Read [GUI worker guide](GUI-WORKER-GUIDE.md) for deployment and operation. The existing Python server token still protects all worker routes; no cookie/credential editing endpoint is provided. Default state and credentials paths match the 1.40.13 CLI guide. Trusted server startup options --worker-state-root, --worker-credentials and --worker-node can change local configuration; HTTP clients cannot supply arbitrary paths or commands. Restarting/closing the companion does not discard or terminate a running detached worker. No startup service, port or AdGuard configuration is changed.


### Opt-in detailed timing capture

Companion 1.41.5 adds **Lookup status → Detailed timing diagnostics**. Resume
processing, select **Start 5-minute timing capture**, wait about 5½ minutes,
then select **Download timing report**. This measures the existing scheduler;
it does not change intervals, quotas, priorities, queues or mute rules.

The bounded report `xflushx-detailed-timing.json` records local claim/dispatch/result
RPC elapsed time, X operation elapsed time (connection/TLS through buffered response),
actual pacing/idle/retry sleeps, and residual task computation by operation. The
server breakdown is nested within the corresponding local RPC, not additional elapsed time.
CPU is worker CPU sampled through the final save; `unaccountedMs` includes small
between-stage gaps and capture overhead. `task-other` is a derived residual rather
than a contiguous trace interval. No account IDs, handles, URLs, request/response
bodies, credentials, raw errors or headers are recorded. HTTP status codes are included.

Capture is opt-in, lasts at most ten minutes, retains at most 1,500 individual events
and continues aggregate summaries if that cap is reached. The worker keeps one report
under its processing state directory. A new capture replaces that diagnostic only.
Writes are at most once per ten seconds, plus start/end; diagnostic failures never
stop processing. A stopped/crashed worker can leave a partial report; inspect its
state and elapsed duration. The capture request expires after ten minutes if not begun.

After installing this instrumentation, Pause/wait/Resume once to load the new Node
worker code. Pausing before installation and resuming afterward also does this.
Cache, saved queues, ownership and authentication files are preserved.


### Local processing optimization in 1.41.6

The location scheduler processes up to 1,000 changed accounts per pass, using an
additive, durable dirty-account table. New accounts, changed location status and
removed exceptions enter it automatically. A one-time migration enrolls existing
unscheduled unknown accounts without replacing cache, queue or review records.

A claimed task and its replay receipt now commit together, rather than committing
scheduler cursors, leases and receipts separately. SQLite uses WAL with
`synchronous=FULL`; this retains crash durability while allowing database readers
alongside commits. Keep SQLite WAL/SHM sidecars together with the live database;
use SQLite's backup API rather than copying a live database file alone.

Paired dashboard polls share heavy count queries for at most two seconds. Control
state, operation pause reasons and quota deadlines remain fresh. Mute dispatch,
read-only reconciliation, rate limits and X request spacing are unchanged.
Timing reports add `commitMs` within claim RPCs and `resultServerMs` within result
RPCs, separating server execution from total local round-trip elapsed time.


### Idle polling and rule evaluation in 1.41.7

Rule evaluation uses an additive persistent dirty-record queue. Cache facts, policy
revisions, invalidated evaluations and removed exceptions populate it automatically.
The migration queues only previously unfinished evaluations; completed cache records,
location jobs, review items and encounter times are retained. Evaluation receipts carry
a generation so older results cannot clear newer facts, including changes sharing the
same timestamp. Rule changes still re-evaluate the relevant cache without re-fetching X.

The empty-queue probe starts at the dirty table rather than traversing cached accounts.
Polling fairness counters and the latest claim duration stay in memory while idle;
productive task claims continue to persist their retry receipts and ownership state.
A truly read-only poll performs no telemetry writes or commits. Mutations, results,
queue changes and actual task claims retain FULL-durability transactions. The previous
capture controls and pacing are unchanged; repeat a five-minute capture after upgrading.


### Server activity timing in 1.41.8 (instrumentation only)

The existing five-minute timing capture also exports a `serverActivity` section.
It labels dashboard/status, Chrome sync, worker RPC and main-loop maintenance
activity using fixed categories. Per-request lifecycle time is split into
request-line/header reading, handler work, request-body reading/parsing, JSON
serialization and response writing. Background entries include journal ingestion,
update checks and worker restart checks. Nested phases must not be added to their
parent elapsed time, and server activity overlaps worker timings.

Worker local RPCs carry a numeric send timestamp. `sentToAcceptedMs` measures from
that timestamp to socket acceptance, including client preparation/local transport;
it is not a measurement of pure server queue time. Long incomplete/idle connections
can appear as `incomplete-request` activity. No addresses, raw paths, query strings,
headers, request bodies, account identities or raw errors are retained. The capture
covers main-loop background work, not CPU used by unrelated Pi services.

Server activity is held in bounded memory for the capture (1,800 events plus the
20 slowest events); a buffer extends 60 seconds beyond the requested duration to
allow worker startup and completion. Export aligns retained events with the worker
capture window and reports dropped events. It is not retained across a server
restart. Existing worker reports remain on disk; the combined report is assembled
when downloaded through the authenticated dashboard endpoint. No SQL, scheduling,
threading, timeouts, intervals or queue logic changed in this diagnostic build.

Pause before installation, resume afterward, then use the same timing-capture
buttons. Keep dashboard usage and Chrome sync unchanged for a representative test.


### Non-blocking dashboard projections in 1.41.9

Frequent Pi status responses serve shared cached counts. Pause/resume state, active
rules, quota headers and cooldown deadlines are still read live on the existing
single-threaded writer. A separate read-only SQLite connection refreshes counts
approximately every three seconds plus computation time. The UI shows when counts
were refreshed and shows a loading state during initial preparation.

Map, date/location charts, share activity and all drilldown models are retained.
The existing snapshot model runs on a separate read-only connection only when a
Dashboard or Share activity tab requests charts. Requests share one background
calculation; the latest completed chart snapshot stays visible during refresh.
Chart snapshots refresh at most once per minute and retain their captured-at time.
Each projection uses one SQLite read transaction for a consistent view. No new X
requests are generated, and no writer connection is shared with background threads.

The timing report labels `dashboard-calculation` and `status-calculation` separately.
Those calculations can overlap worker requests and must not be interpreted as main
server blocking time or added to worker elapsed time. Existing server request
acceptance and lifecycle timing remains available for the next before/after capture.
Readonly projection failures retain previous data and retry, without pausing workers.
All authoritative cache, queue, rule, ownership and mute records remain in SQLite;
only derived display data is cached in memory. Restarting rebuilds display caches.


### Quota-aware location scheduling in 1.41.10

Location deadlines use X's reported endpoint remaining/reset values, with a five-second
finish margin. Hard minimum spacing, endpoint/app quotas, Retry-After, shared cooldowns
and rate-limit backoff still take precedence. No quota is invented when headers are
absent; the existing fair scheduler supplies the initial lookup to learn them. Deadlines
are recalculated after observed location responses and persist across worker restarts.

A due location lookup takes priority over optional discovery/follower work. During a
mute/unmute task's waits, the serial worker may acknowledge one due location task before
resuming the original mutation's saved lease. There are no concurrent X requests.
The normal shared gap is respected before resumption; failed location handoffs cancel
the pending mutation attempt rather than bypassing a cooldown. Existing dispatched
writes still use read-only reconciliation after interruption. Mute dispatch additionally
requires an up-to-date cache evaluation and current matching rule/exception state.
Network request timeout accounting starts after deliberate local waits.

The interval card distinguishes minimum spacing from the current quota target. Detailed
timing downloads include quota counters at capture request and at download, plus the
last eight observed windows. Last reported remaining is not a claim about unseen usage
by other clients. A full uninterrupted reset window is needed to evaluate utilization;
a five-minute capture measures interleaving and throughput. Late-request counts use a
one-second scheduling tolerance, and do not override any request gate.

The queued cosmetic change also removes the duplicate Category share tooltip bar and
shows its percentage as a compact badge. Muted-count and cumulative-share bars remain.
All authoritative cache, pending/review work, rule and mute records are preserved.
