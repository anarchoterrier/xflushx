# Privacy and data handling

Last updated: Dec 4, 2026. Applies to the current xflushx source distribution.

## What xflushx does

xflushx is an independent extension for controlling the X/Twitter browsing experience: location-based mute rules, account review, ad hiding, autoplay control, clean copied links, media actions and post screenshots. It is not affiliated with or endorsed by X Corp. or Google.

## Data stored on your device

The extension uses Chrome storage.local for preferences; country/region rules and aliases; target account IDs and handles; X-reported Account based in and Connected via labels; lookup results and errors; follower counts and observation dates; mute/unmute action records; imported mute-list snapshots; Always allowed exceptions; encountered-account markers; completed rule-evaluation decisions; and persistent queue, progress, failure and rate-limit information. Some records are associated with your signed-in numeric X account ID to keep different viewers' rules/actions separate. These records can identify accounts.

This storage is separate from the source directory. xflushx does not upload it to a maintainer server or use Chrome storage.sync to synchronize it. Public location labels can be inaccurate or stale; they do not establish nationality, physical location, VPN use or who operates an account. Follower counts are last observed, not live.

## Session access

On permitted X/Twitter hosts, xflushx reads the ct0 CSRF cookie and twid signed-in account ID cookie at runtime. It does not explicitly read the auth_token cookie. Authenticated requests use the browser's existing session cookies. Cookie values and request authorization headers are not saved to extension storage or included in baseline exports. The signed-in numeric account ID can be retained as a viewer key in local records.

The shared web-client application token in extension/api.js is application configuration, not a contributor's personal login credential.

## Passive page processing and requested actions

To identify rendered accounts and display country badges, xflushx inspects user objects attached to X components and user data in responses already loaded by X. The identity/metrics bridge forwards numeric IDs, handles and validated follower counts to the extension, not full responses, private messages or authorization headers. Optional discovery also processes account cards on search and list pages you browse; it does not launch searches autonomously.

Automatic muting is off by default. When enabled, it uses your selected rules and the signed-in X session to perform location checks and mute matching accounts, including matching accounts from the bundled directory. Missing-location muting is a separate preference. A separate, off-by-default location accuracy warning rule can mute successful lookups where X explicitly reports that the location may be inaccurate. That boolean is retained locally when supplied; it is not proof of VPN use. Older cached accounts are not automatically re-scanned for it. Always allowed exceptions protect accounts from automatic muting; unmute is an explicit action. Changing rules or clearing local records does not undo existing X mutes.

Follower counts are retained when present in account data X already loads or in normal location, mute-list, mute/unmute or mute-state responses. Numeric account IDs bind counts to the intended accounts. Passive collection does not make additional follower-profile requests. Separately, when an account processed by the location/rule or mute-location pipeline has no cached count, a persistent local queue makes an authenticated profile request. It stores pending IDs/handles, attempt/lease/retry state and failure messages locally; known counts are skipped, repeated requests are deduplicated and request spacing/quota cooldowns apply. It does not sweep every cached account on installation. The explicit Refresh count button makes a single authenticated profile request for the selected account. It uses a cached/displayed handle, verifies the returned numeric ID, and stores the count and observation date locally. It does not start a bulk queue or change mute rules. Requests obey shared pacing/cooldowns; failure preserves the previous count. Counts support local sorting and review; no automatic exemption is based on popularity.

Ad hiding and autoplay prevention process the current page locally. Link cleanup modifies copied X/Twitter URLs. The media menu defaults off; link cleanup, ad hiding and autoplay prevention default on. Browse discovery defaults off. These controls can be changed in the toolbar popup.

## Network destinations and recipients

- x.com and twitter.com: X receives authenticated account/location requests, mute-state checks, mute/unmute actions and muted-list imports. Ordinary profile links open X when selected.
- api.x.com: X receives the selected screen name and request settings for an authenticated profile lookup when missing counts are automatically enriched, Refresh count is clicked, or the profile query is needed to verify mute/unmute state after the legacy state endpoint returns 404.
- pbs.twimg.com: X's image service receives asset requests for user-requested image actions and screenshot rendering. Screenshot image fetches omit credentials.
- video.twimg.com: X's media service receives requests to retrieve/save the selected video or animation.
- cdn.syndication.twimg.com: X's public post-metadata service receives the selected post ID when needed to resolve a video/animation action; the metadata request omits credentials and is not retained as a cache record.

Network services receive request information such as the connecting IP address. X's own handling of requests is governed by its policies. There is no xflushx-owned server, analytics endpoint, advertising service, remote rendering service or telemetry. The extension does not sell account records or send them to a maintainer. Documentation/source links open only when chosen. The map and packaged baseline load from bundled files.

## Media, clipboard and screenshots

Requested image/video downloads are saved using the browser's download facilities. GIF conversion and post PNG rendering run on the device. Screenshots process the selected post's visible author details, cached location labels, date, text and media previews. Post text/full rendered screenshots are not added to the location cache or uploaded to a rendering service. Copy actions write the selected image or link to the clipboard. Saved files and clipboard content remain under your control; sharing them is a separate action.

## Bundled public account-location directory and optional export

The repository and extension package include a directory of actual public target-account IDs, handles and previously reported location/source labels. This is intentionally distributed public data, not an export of contributors' rules, mute decisions, credentials or private messages. It may be outdated. It is enabled by default through Use shared baseline; recipients apply their own rules, and automatic muting remains off until enabled.

The baseline export action creates a local JSON file containing those same four types of public facts. It excludes known viewer IDs, mute states, rules, exceptions, errors, dates, follower counts and credentials. It does not upload the file. If you send an export to a maintainer for inclusion in a release, its account-location associations become public when included. Exporting alone does not publish it.

Source releases also contain executable code, geographic data, documentation and tests. They do not include contributors' browser profiles, session cookie values, personal rule exports or private mute histories.

## Permissions and host access

| Permission / access | Current use |
| --- | --- |
| storage | Save preferences, local account facts, viewer-scoped actions/exceptions and persistent queues |
| unlimitedStorage | Allow the local account cache and discovery backlog to grow beyond Chrome’s default 10 MB extension-storage quota |
| cookies | Read ct0 and twid on permitted X/Twitter hosts for the existing signed-in session |
| downloads | Save requested images, videos, converted animations and post PNGs |
| clipboardWrite | Write requested images and links to the clipboard |
| alarms | Wake persistent lookup, mute, sync/reconciliation work; resume eligible work after cooldown/startup |
| x.com / twitter.com content-script and host access | Apply page controls, detect account identities, render badges/menus and perform authenticated X operations |
| api.x.com host access | Retrieve the selected account’s follower count for missing-count enrichment, explicit refresh or verified mute-state fallback |
| pbs.twimg.com / video.twimg.com host access | Retrieve requested image/video assets and screenshot media |
| cdn.syndication.twimg.com host access | Resolve public metadata for the selected media action |

## Retention and controls

Local records remain until removed by applicable controls or browser extension-data removal. Lookup status & cache can clear one or all location lookup results; this is not a full reset of follower records, histories, exceptions, queues or packaged baseline files. 

Disable automatic muting, discovery or page features through their controls; Uninstalling the extension normally removes its local extension storage, but not X-side mutes or files you downloaded/exported. Browser/profile backups and files you share must be managed separately. Do not share browser profiles, HAR captures, cookies or private diagnostic material publicly.

## Chrome Web Store data-use commitments

xflushx uses accessed data only to provide its disclosed X browsing and account-review features. It does not use or transfer user data for advertising, data brokerage, creditworthiness or lending decisions. Its use of user data is intended to comply with the Chrome Web Store User Data Policy, including Limited Use requirements. This commitment is not a claim that Google has reviewed or approved the extension.

## Flag emoji images

Supported regional-indicator pairs in account display names may render as bundled flag images. The original Unicode remains on the page. Assets are read from the extension package; no account or image data is sent to an external emoji service.

Local account metadata may include explicitly observed government verification status and unavailable / changed-handle status with the last check and reason. These help group missing locations and avoid retrying unavailable accounts automatically. They are not included in the shared location baseline.

Update checks contact GitHub once daily while the browser is running, or when requested. Only the public extension manifest is fetched, without cookies or X account data. GitHub receives ordinary connection information such as your IP address. Last checked version, time and errors are stored locally. Updates are never downloaded or installed automatically.

Bulk restoration stores a short-lived preview and a local viewer-scoped job containing target IDs, progress and failed unmute details. It contacts X only after confirmation and does not create Always allowed exceptions.

The optional activity-sharing card is generated locally from recorded mute times and aggregate Account based in labels for the selected X account. Clipboard and PNG exports contain aggregate counts, locations and the report window, not handles, numeric account IDs, credentials or personal rules. Copy/download actions require a user click; nothing is sent to X or GitHub automatically.

Encounter records include local first-seen and last-seen dates for unique-account activity summaries. Repeat visits update last-seen at most once per minute; these dates are not sent to any service.

Share to X sends the visible edited caption to X in a compose URL only after a click and successful image copy. The image stays on the clipboard until the user pastes it. Nothing is posted automatically.

Local lookup-throughput statistics store minute-level aggregate success, failure and rate-limit counts for up to two hours, plus tracking and latest-completion dates. They do not contain account handles or target IDs and are not exported with the shared baseline.

Lookup diagnostics can include the most recent 20 scheduler-cycle timings, request duration and aggregate queue/throughput measurements. These remain local until explicitly copied; they do not contain account names, target IDs, cookies or authorization headers.

## Optional Pi companion mode

Full Chrome mode sends no data to a companion. If the user selects Pi companion mode, the extension asks for host access to the chosen private IPv4 server and stores that server's address, companion access token, account binding and sync cursor in extension-local storage. The remembered companion address and token remain in extension-local storage when returning to full Chrome mode, until the user chooses Forget saved connection. Saved credentials are reused only for the same Pi address and X account; the settings page receives a saved-login indicator rather than the stored token. The X authentication values are not copied from Chrome or included in setup/sync requests. The Pi uses the private credential file the user previously configured locally.

Initial setup sends the selected account's rules, exceptions, cached location/follower facts, current mute records, saved encounter times and pending discovery/lookup work to the user's Pi. Later synchronization sends newly detected handles and numeric account IDs with detection time/source and public request templates, and receives updated cache facts, counts, exceptions, policy, processing status and mute state. A persistent local outbox and Pi change feed retain work across connection interruptions. Sync operates while Chrome runs, without requiring the settings tab; Pi processing continues independently while Chrome is closed. Returning ownership transfers pending work and request cooldowns before Chrome resumes X requests.

The Pi stores its data in local SQLite and queue/checkpoint files and may issue authenticated location, follower, discovery, mute and explicit unmute requests to X according to the user's rules and actions. It verifies numeric identities and the local session's viewer ID. These data are not sent to an xflushx maintainer or ChatGPT. The existing self-hosted dashboard login and any server backups stay local to the operator. HTTP LAN connections are unencrypted; choose a trusted private network or configure HTTPS.

## Legacy aggregate-only companion preview



When explicitly requested, the companion setup page creates a JSON file with the selected account's aggregate dashboard/share metrics, rule labels and key settings. The user manually imports the file to their local companion server, or may opt into five-minute snapshot publishing in a locally configured build with a permission for one specific private IPv4 host. Publishing operates while the companion tab is open; closing or stopping it ends synchronization. The access token stays in tab memory and the requested host grant may remain until revoked. HTTP transport is unencrypted. The snapshot does not contain raw local storage, account IDs, account handles, X cookies or X authorization headers. The self-hosted server retains the latest snapshot and user-submitted URLs with review timestamps in SQLite. Rules and submissions may be private. No maintainer receives this data automatically; use a trusted network, preferably encrypted transport, and do not expose the server publicly. The inbox does not contact X or perform mute actions. Manual export requires no additional Chrome host permissions. The standard manifest has no companion host grant; optional sync uses a local configuration and explicit host consent.
