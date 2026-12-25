# xflushx

Exporting a public account-location list from your Pi? See [Publish discovered account locations](docs/PUBLISH-LOCATIONS.md).

An independent Chrome extension for customizing the X/Twitter browsing experience: location mute rules, account insights, ad and autoplay controls, clean links, media actions and post screenshots.

## Execution modes (1.41.0)

**Full Chrome mode** is the default and retains all browser and account-processing features. No companion is required.

**Pi companion mode** loads only account detection and cached location tags in Chrome. The Pi owns location lookups, rule evaluation, verified mute/unmute actions, reply discovery and missing follower requests. Chrome submits new IDs through a persistent outbox; cached locations, counts, exceptions, policy and current mute state synchronize back automatically. Closing the setup panel does not stop syncing. Chrome must be running to discover accounts or receive updates; the Pi continues its own queues while Chrome is closed.

Connect through **Optional local companion server → Where xflushx runs**. Initial setup copies existing data automatically; later transfers are incremental. Mode changes preserve queued accounts, discovery checkpoints and cooldowns. Manage Pi-mode rules and account actions on the Pi dashboard. See [the update and mode guide](companion/GUI-WORKER-GUIDE.md). The older file handoff tools remain available for backups and legacy installations.

## Setup guide

The popup’s setup prompt can be dismissed permanently; the Setup guide tab remains available before Share activity.

Open **Setup guide** from the extension popup or the Setup guide settings tab for illustrated instructions. The images are also available here: [Download](extension/onboarding/01-download.jpg) · [Install](extension/onboarding/02-install.jpg) · [Configure](extension/onboarding/03-configure.jpg). Current control names and instructions are included in the in-extension guide.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and enable Developer mode.
3. Choose **Load unpacked** and select the `extension` directory.
4. Refresh open X tabs.

After updating the files, reload the extension and refresh X tabs. No build or dependencies are required.

## Features

- Remove query strings from copied X/Twitter URLs, with an on/off switch.
- Optional photo menu: Save image, Copy image, Copy image link, and Open image. Falls back to displayed size if original size is unavailable.
- Local country/region mute rules with a bundled UN-based hierarchy, supplemental entries, custom display labels, explicit aliases, and custom locations.
- Independent region-label and country controls, plus an Allow/Mute preference for successful lookups without a location.
- Cached location lookups by permanent numeric account ID, persistent pending queues, and automatic rate-limit cooldown recovery.
- Video downloads and local animated-GIF conversion through the optional media menu.
- Unmute with permanent local exceptions, grouped mute history, inline country-code badges, and a local KPI dashboard.
- Review unexpected location labels and map them manually. Each distinct unaddressed label contributes one toolbar badge alert.
- Import the signed-in account's muted list and distinguish verified tool actions, legacy/outside-tool mutes, and older records.

Automatic muting and the photo menu default off. Link cleanup defaults on. No personal rules or mute decisions are bundled. A shared directory of previously reported public account-location facts is included; recipients apply their own rules.

## Chrome Web Store preparation

See [CHROME-WEB-STORE.md](CHROME-WEB-STORE.md) for draft listing text, permission explanations, submission tasks and remaining functional review items. These materials do not mean the extension has been submitted or approved.

## Privacy

See [PRIVACY.md](PRIVACY.md) for stored data, permissions, and network requests. This source distribution contains no browser profiles, cookies, private account data, screenshots, or local rule exports. The shared baseline contains public target-account IDs, handles and reported location labels. Tests use synthetic fixtures and do not contact X.

## Development

Requires a current Node.js release supporting Unicode regular expression `v` mode. Run from the repository root:

```sh
node tests/run.cjs
```

The tests cover matching, identity handling, queueing, cache behavior, mappings, provenance, and UI logic using mocks. They do not replace testing against a signed-in Chrome session.

## Limitations

The extension uses undocumented X web endpoints and rendered React user objects. X can change these interfaces. Failed or ambiguous identity lookups never trigger a mute. X's reported location is not proof of nationality, VPN use, or account-creation location.

Location checks run gradually. Failed attempts remain cached until explicitly cleared. Changing rules does not undo existing mutes. Mute provenance is based on local recorded actions; manual changes between list syncs cannot always be reconstructed.

## Data and references

The bundled country/area hierarchy is derived from [UN M49](https://unstats.un.org/unsd/methodology/m49/overview/). North America is an additional composite of Northern America, Central America, and the Caribbean; it is distinct from UN Northern America.

Request-format references:

- [X request examples](https://github.com/fa0311/twitter_api_safe_relay_skills/blob/main/skills/twitter-api-relay/requests.ndjson)
- [Wire protocol documentation](https://github.com/mudrii/gobird/blob/main/docs/wire-protocol.md)
- [Mute endpoint reference implementation](https://github.com/d60/twikit/blob/main/twikit/client/v11.py)

This project is independent of X Corp. The original project code is licensed under GNU GPL version 3 only (`GPL-3.0-only`). See [LICENSE](LICENSE). Distributed modified versions of covered code must meet the GPLv3 source-availability and licensing requirements. Commercial use is permitted.


## License scope

The GPLv3 applies to the original project code. Existing third-party material and geographic reference data retain their applicable terms and attribution. References to X endpoints and shared web-client configuration do not grant rights over X services or trademarks.


## Animation downloads (1.8)

With Photo actions menu enabled, right-click a video-backed GIF and choose **Save as animated GIF**. Conversion happens locally, without a server or additional software. The output is a looping GIF at up to 320 pixels on its longest side and 10 frames per second. Animations longer than 15 seconds are rejected without truncation; **Save original video** preserves the original MP4 instead. Conversion shows progress and may take a little time.

Native GIF, animated PNG, WebP, AVIF, and other images use **Save image (native format)**. Saving preserves the bytes and format returned by the image host; it does not flatten or convert native image animations. Copying an image to the clipboard remains a separate PNG operation.

GIF detection supports X's `video.twimg.com/tweet_video/` MP4 sources and matching GIF poster URLs. Other video players or changed X markup may not be detected. Reload the extension, accept access to `video.twimg.com` if Chrome requests it, and refresh open X tabs after this update.


### GIF overlay detection (1.8.1)

Right-clicking a transparent player overlay is supported by locating the media under the pointer. For blob-backed players without an exposed media URL, the extension can resolve the clicked post's GIF using X's public syndication metadata. This request runs only after choosing an animation action, uses no session cookies, and does not persist the response. Private or unavailable posts may not resolve through this fallback. Refresh X tabs after updating.


## Connected via rules (1.9)

Location rules now match either **Account based in** or the geographic portion of **Connected via**. For example, `Australasia App Store` matches the `Australasia` region label. The settings page has an **Include Connected via in location rules** checkbox (enabled by default); disabling it restores account-based-only matching. The two original values remain separate in the cache and muted-account table. Verified new mute records identify which field and rule matched. Generic client labels such as Web and Android are not treated as geographic locations.

Australasia is an explicit custom group using the UN Australia and New Zealand region for optional country inclusion; X's boundaries may differ. Selecting its region-label checkbox alone does not select its constituent countries. New unrecognized Connected via geographic labels enter the normal mapping/review workflow.

Older cached entries did not store Connected via. Use **Refresh older caches missing Connected via** to explicitly allow a new lookup for old successful/missing results. This does not clear current-format results or failed lookups, and never unmutes accounts. Encountered accounts are queued again; use **Check pending locations** to refill locations for the imported muted list. A fresh lookup stores both fields, then returns to check-once caching. The new behavior has automated fixture coverage; it still requires a live signed-in X check.


## Account detection fix (1.9.1)

An IntersectionObserver race could leave an already visible account unqueued when its numeric ID arrived later. The observer is now explicitly re-armed when the ID binding changes. Profile visits no longer require the profile heading to contain a self-link. The identity reader passively extracts numeric ID / handle pairs from same-origin GraphQL responses already requested by X (fetch and XMLHttpRequest), with rendered-user data retained as a fallback. It does not add identity requests, modify headers, store response bodies, or forward tweet/message content. Only validated numeric ID / handle pairs are forwarded to the isolated queue. Location responses must still match the expected ID before they can trigger muting. Refresh X tabs after loading the update.


## Mute diagnostics and explicit retry (1.9.2)

Lookup status & cache accepts a numeric account ID or @handle. Its detail view shows the cached lookup, whether automatic/Connected via matching is enabled, the current matching rule/field, global pause reason, and recorded mute attempts with their errors. Handles are only a local search aid; lookup/mute identity remains numeric.

Resume queue / retry failed mutes authorizes one new attempt for previously failed or interrupted mute actions encountered again. It reuses cached locations and rechecks existing mute state before any write, so it does not blindly submit an uncertain mute twice. Confirmed successful mutes are not retried. Failed location lookups remain cached until separately cleared. A retry that fails again requires another explicit Resume action. No mute success is inferred from merely detecting or caching an account.


## Mute-state verification (1.9.3)

If an accepted mute response omits the expected account/muting fields, a read-only follow-up checks the requested target's current mute state. Success is recorded only with explicit muting=true. A returned mismatched account ID is rejected. If the follow-up still reports false or no state, the attempt stays failed with a specific diagnostic; Resume queue checks again using cached location data. An account already muted after an older uncertain attempt is shown as muted with uncertain origin, not falsely credited as a verified tool action or classified as definitely legacy. This adds a follow-up request only when the write response is insufficient.


## Video downloads (1.10)

With Photo actions menu enabled, right-click a video to choose **Save video** or **Copy video address**. Direct X MP4 sources are saved as video files without conversion. For blob-backed players, public post metadata resolves an MP4 variant; the highest reported bitrate is selected. When there are multiple videos, the player poster is used to identify the clicked one. GIF and native photo actions remain available. Live/HLS-only, private, unavailable, or ambiguous media may not expose a downloadable MP4 and return a clear error. No additional software is required. No extra host permissions are added by this release.


### Quoted-post video downloads (1.10.1)

Video resolution also examines quoted posts, including nested quotes. Repeated media entries are deduplicated by MP4 sources; unrelated reply-parent media is excluded. If several videos remain, the clicked player's poster selects the matching media; ambiguous results return an error rather than downloading an arbitrary video.


## Compact cache and player targeting (1.11)

Lookup status & cache groups all cached accounts by Account based in. Groups start collapsed and show account/mute counts; expanding them shows Connected via and action state. Click a handle to inspect its existing diagnostic record. Red rows with struck-through handles indicate muted state from the selected account's latest confirmed action or list snapshot; failures, interrupted actions, other-account records, and accounts absent from a newer complete snapshot are not marked muted. Cache maintenance and request settings are collapsed separately.

Video targeting also recognizes lazy player containers, video thumbnail placeholders, and control/letterbox areas outside a video element's bounds. Source resolution still checks quoted-post media and restricts downloads to X MP4 sources. These changes have automated coverage; live player variations may still need browser verification.


## Inline cached country codes (1.12)

Cached accounts display a bold location-code pair after the display name and before verification: **Account based in / Connected via** (for example US/US or JP/JP). Different codes are red. Countries keep their ISO 3166-1 alpha-2 codes. Recognized regions use distinct three-character xflushx abbreviations; these are display conventions, not ISO codes. Unmapped locations, unavailable values, and generic connection clients without a location use XX and make the pair red, including XX/XX. Codes come from the bundled UN country/area ISO fields and explicit aliases; regions are never guessed as countries. The native profile hover card shows both reported values.

This display uses existing numeric-ID-bound local cache records only; it performs no extra account requests or identity lookup. Uncached accounts are not labeled. Earlier cache records missing Connected via will show XX on that side until explicitly refreshed. Names in quoted posts use the same treatment. Placement is tested against a mocked name/verification layout and still needs confirmation against the live X layout.


## Compact quote authors (1.12.1)

Quoted-post cards with plain-text author headers are now observed even without the usual User-Name profile anchor. A dedicated @handle span plus avatar identifies the rendered author header; body mentions within tweetText and cards without avatars are excluded. The handle is bound to a validated numeric identity learned from X's existing response before the card can be queued. Late identity arrival re-arms observation, and the normal shared ID cache prevents duplicate location lookups. Inline country labels also support these quote headers. The extension still does not locally remove already rendered quote cards; inspect cache/mute confirmation to verify action success. Live markup variants still need browser confirmation.


### Profile-heading identity fallback (1.12.3)

When the identity response was already loaded or missed, a plain profile heading is inspected for matching numeric user data, without requiring a profile link. About, replies, media, highlights and articles paths are recognized. Conflicting or differently named user records are rejected. The cache search now supports partial handles; selecting an account for cache maintenance still requires its full handle or numeric ID.


### Consistent cache filtering (1.12.4)

Search cached accounts accepts partial handles with or without @, case-insensitively, as well as exact numeric IDs. The tree is filtered and matching branches open automatically. Full-handle/ID matches open diagnostics; a single partial result can also be inspected, while multiple matches remain listed for selection. Cache clearing requires an exact selected account and is disabled for ambiguous or partial queries. Clearing the search restores the tree. Asynchronous refreshes use a sequence guard so stale reads cannot overwrite newer search results. Search is local and performs no account requests.


## Native profile-hover location details (1.13)

Country-code badges no longer use a browser title tooltip. Cached Account based in, Connected via, the location-code pair, and the code explanation are appended as a compact location section at the bottom of supported native X profile hover cards. A DOM observer updates newly opened cards promptly; reused cards remove or replace stale subjects. No lookup is initiated when hovering an uncached account. X's hover-card markup can change, so live placement still requires browser verification.


## Automatic rate-limit recovery (1.15)
The extension continues collecting discovered account IDs into a local pending queue during a cooldown. The queue is deduplicated by signed-in account and permanent target ID, persists across background-worker/browser restarts, and resumes with the same X account signed in and Automatic muting enabled. Chrome must be running to process work. No new API lookups run during the cooldown.

HTTP 429 responses use Retry-After and x-rate-limit-reset when available, with a small safety margin. Without server timing, the cooldown starts at 15 minutes and doubles for repeated limits, up to 24 hours; the backoff resets after a day without throttling. Location lookup pacing starts with a configured five-second target and increases by one second after each actual location HTTP 429. Explicitly exhausted endpoint/daily quotas wait for reset; nonzero remaining quota does not trigger predictive slowing. Mute operations retain 30-second job spacing (verification may require multiple requests within a job). Queue status shows the pending count and scheduled resume time. Old indefinite HTTP 429 pauses are upgraded automatically. Successful cached results remain; only explicitly rate-limited lookups retry automatically. Other failed/interrupted lookups and authentication pauses retain their existing manual recovery behavior.


## Local dashboard (1.18)
The Dashboard tab displays recorded mute totals by location and origin, current verified tool mutes by date over the last 14 days, cached lookup outcomes, location coverage, country-code disagreements, local exceptions, and queue/cooldown health. Mute totals and pending work are scoped to the selected X account; cache metrics are shared locally. These are latest-record metrics rather than lifetime analytics. The dashboard reads local storage only and makes no additional X requests.


## Automatic mute reconciliation (1.19)
Unconfirmed or interrupted mute attempts receive read-only state checks, one per eligible minute, sharing the account request interval and rate-limit cooldown. A current confirmed mute after a recorded attempt is credited to the tool, per the configured attribution convention, with inferred-after-attempt metadata retained. The displayed date is the original attempt date without a time. Confirmed unmutes clear active errors and update the local list. Unknown responses preserve uncertainty and retry later rather than asserting success. Complete mute-list syncs can also reconcile these records without extra state requests. Original attempt errors remain available as history.


## Queue fairness (1.19.3)
Account encounters no longer postpone the existing queue alarm. Cached pending accounts receive priority over new location lookups, with oldest-first ordering within each stage. New encounters stay in the persistent queue rather than consuming a request slot ahead of existing work. Per-account diagnostics include pending entries, local exceptions, the next request time, and cooldown state.


## Re-check cached account rules (1.20)
In Rules → Lookup status & cache, each cached-account row has a Re-check rules button. It compares cached location fields to current rules and queues matching accounts for normal processing. Always allowed exceptions and own-account exclusions remain in force; nonmatches remain allowed. The request is scoped to the selected signed-in X account and numeric target ID. It does not refresh location data, bypass cooldowns, change rules, or authorize retries for unrelated accounts. Current mute state is verified by the normal worker before recording success.


## Cached accounts needing attention (1.20.1)
Amber rows identify cached accounts that match the current location rules but lack a confirmed mute for the selected viewer and have no Always allowed exception. Country and Connected via groups show attention counts. Matching queued accounts remain highlighted until their mute is confirmed. Own-account exclusions, missing-location policy, country expansion, mappings and the Connected via toggle are respected. This indicator is read-only and remains visible if automatic muting is switched off.


## Performance improvements (1.20.2)
Identity bursts are batched into one feed scan, unchanged bindings do not rescan, and background X tabs skip periodic feed work. Repeated rendered-user identity searches share per-scan results. Location matching uses indexed names/IDs and cached hierarchy expansion. Cache attention calculations reuse results within a render. Collapsed cache groups create account rows only when expanded or searched. Settings updates are coalesced; hidden tabs defer their expensive refresh until opened. Identical pending queue entries are not rewritten on every encounter. These changes do not clear cached data or alter mute rules.


## Kosovo supplement (1.20.3)
Kosovo is a separate supplemental country/area entry under Southern Europe using UN statistical code 412. Rules for Kosovo and Serbia remain independent. No ISO 3166-1 code is assigned in the dataset for Kosovo, so ISO badges fall back to XX.


## Shared location baseline (1.21)
Rules → Shared location baseline provides a privacy-filtered export. It contains only numeric target IDs, display handles and the reported Account based in / Connected via labels from successful current-format lookups. The extension excludes known signed-in viewer IDs, personal mute decisions, allow exceptions, rules, errors and lookup timestamps. Export is local: no upload or telemetry occurs. Review the file before sharing it.

Maintainers can package a reviewed export using `node tools/bundle-baseline.cjs PATH_TO_EXPORTED_JSON`, then bump the extension version and run the test suite. The bundled file is `extension/shared-baseline.json`. Version 1.21.1 includes 5,874 shared account-location records. These are previously reported labels, not guaranteed current locations.

Packaged facts seed missing cache entries on installation/update without replacing locally observed results. With Automatic muting enabled, the default-on “Automatically queue bundled accounts matching my rules” option queues matching bundled IDs for the signed-in viewer. Local allow exceptions and own-account exclusions are honored. Disable this option to stop proactive baseline jobs; the cached facts can still be reused for accounts encountered normally. Matching uses the recipient's own rules and aliases. The baseline bypasses location lookups, not mute-state checks, mute requests, shared spacing or cooldowns. No personal mute list is imported. Reported locations can become outdated.


## Retry failed location lookups (1.21.2)
Rules → Lookup status & cache now has Retry failed lookups. Each failed row also offers Retry lookup rather than a rule-only recheck. Retries are persistent, deduplicated and scoped to the signed-in viewer, excluding own/Always allowed accounts. Successful, missing and unrelated cache entries are preserved. Failed records are replaced only when their queued retry actually starts; each explicit action permits one attempt. Request spacing and HTTP 429 cooldowns remain intact. An explicit retry can resume a non-rate-limit pause; if the request fails again, its new error remains visible. Successful retries proceed through normal rule evaluation and mute confirmation. GraphQL diagnostics now retain a bounded error code/message with known request credentials redacted; raw responses are not stored.


## Country display regression fix (1.21.3)
The rendered-identity scanner now deduplicates a handle only after a numeric account ID is found. An earlier avatar link without user data no longer prevents a later name link from supplying the identity needed by inline country badges and hover-card location details. Returning to an X tab also schedules an immediate identity/display refresh. Cached facts remain ID-bound; this does not add location requests or trust handles as cache keys.

## Identity compatibility update (1.21.4)

Recognizes typed Relay `User:` references attached to account fragments, including fragments nested in React children. Numeric account IDs remain the cache keys; malformed references, other object types and conflicting IDs are rejected. Reload the extension and refresh X tabs after updating.

## Header layout update (1.21.5)

Country badges sit beside the outer display-name wrapper in a single horizontal row, including when X nests the name in a column layout.

## Profile popup compatibility (1.21.6)

Cached location details also appear in the newer Base UI profile popup. Detection requires a matching @handle and profile link and excludes timeline posts.

## Popup styling (1.21.7)

Location labels and values stay on single rows, with smaller explanatory text. Long values use an ellipsis and expose the full value on hover.

## Baseline packaging (1.21.8)

The shared baseline is packaged as a local manifest plus files of up to 500 records under `extension/baseline/`. This keeps each data file manageable for review. The loader validates and combines all parts before updating the cache; no remote location requests are added.

## Video autoplay control (1.22.0)

The toolbar popup’s Prevent video autoplay switch defaults on. It blocks automatic playback of connected video players, including advertisements and video-backed GIFs. Click a player or use its keyboard play controls to permit that video. Pausing or changing the media source requires another play action. Turning the switch off stops blocking without starting videos automatically. Reload the extension and refresh X tabs when installing this update.

## Hide advertisements (1.23.0)

The toolbar’s Hide advertisements switch defaults on. It hides posts with an exact Ad profile-link label aligned with the advertiser’s header. Ordinary mentions of ads and “From …” attribution alone are not signals. Turning the switch off reveals hidden posts without resuming their media. Detection runs locally on new or changed posts and does not mute advertisers or make requests. X layout changes and localized ad labels may require updates.

## Styled post screenshots (1.24.0)

Open a post’s Share menu and choose Screenshot this post to save a locally generated PNG. It includes the author/avatar, handle, cached location codes and label, calendar date in an unambiguous format such as Jan 4, 2026 (UTC), visible post text and up to four media previews. Single images are fitted in full; multiple images use a cropped preview grid. Video content is represented by its poster image. Reply/repost/like/view/bookmark/share controls and counts are omitted. Only already-visible text is exported; expand truncated posts first. Images are fetched without credentials from the X image CDN; no account-location query or external rendering service is used. Missing location data is labeled rather than inferred from the handle.

## Share menu detection fix (1.24.1)

Screenshot export recognizes individual share-menu labels even when adjacent entries have no whitespace in their combined text. It also supports share menus rendered inside the selected post.

## Menu and label typography (1.24.3)

The screenshot action matches native share-menu typography and spacing and has a camera outline icon. Media context menus follow the page’s light, dark or dim colors, with matching fonts, consistent outline icons, keyboard navigation, and smaller status text. Country badges explicitly use the display name’s font.

## Latest shared directory (1.24.4)

This version bundles 9,002 public account-location records from the latest Dec 9, 2026 shareable export. The directory contains only numeric account IDs, handles, and reported Account based in / Connected via labels; it contains no contributor mute decisions, rules, allow exceptions or lookup timestamps.

## Browsed-page discovery and country heat map (1.25.0)

Enable Discover accounts while browsing in the toolbar popup, together with Mute by location, to include profile cards on X search and list pages. Only verified numeric IDs from already-loaded page data are queued. Scrolling brings further cards into view. No searches are launched automatically; the existing persistent queue, cached results and cooldowns apply. Disabling discovery stops collecting additional cards without deleting already-queued work. Normal timeline/post processing remains unchanged.

Dashboard includes a local country heat map: confirmed muted accounts divided by encountered accounts for each country. Choose Account based in or Connected via. Broad region labels have independent leader-line callouts and never contribute to country shading. Untouched bundled records are excluded; historical locally looked-up accounts are included where viewer-specific encounter history was not available. Small countries/areas missing at the overview scale are listed below the map. All boundary shapes are bundled for offline use, derived from Natural Earth via world-atlas; see NOTICE.

## Share row placement (1.25.1)

The screenshot action is inserted alongside native menu rows instead of at the outer popup edge. Zero-padding wrappers no longer override its row padding, and the item keeps its intrinsic height.

## Immediate map details and muted-account drill-downs (1.26.0)

Country and region hover cards appear immediately with encountered/muted/unmuted counts, one-decimal mute percentages, Always allowed exceptions, matching-but-unconfirmed accounts, queued jobs, failed mute attempts and mute provenance. These are local metrics, with no hover-triggered requests. Chart location labels, map countries and region callouts open a searchable paginated list of matching muted accounts for the selected X viewer. Lists use the same grouping as the selected chart/map; map lists exclude untouched bundled entries.

## Follower-based mute review (1.27.0)

Muted accounts and location drill-down lists show cached follower counts with their last-observed date. Sort highest/lowest first or filter to 1,000+, 10,000+, 100,000+ or 1,000,000+ followers. Unknown values stay last and are excluded by minimum-count filters. The location popup defaults to highest first and includes Unmute & keep allowed actions; the main hierarchy retains its name/date grouping until a follower sort is selected, then orders each country group across mute dates.

Counts are read from user objects X already loads and from existing location/mute-sync responses when supplied. No extra profile lookup or popularity service is called. Sync from X can populate available counts for existing mutes; missing values fill as accounts are encountered again. Metrics are keyed by permanent numeric ID, dated, and cached separately from locations. Popularity controls are for review and do not alter automatic mute rules.




## Hidden ad spacing (1.28.3)

Ad hiding also collapses a dedicated timeline cell (indexed list row or cellInnerDiv) when it contains only the detected ad. Zero height, padding and margins let X remeasure its virtualized row. Shared containers and neighboring posts are not repositioned. Disabling ad hiding or recycling a row into an organic post restores the cell.

## Popup layout (1.28.4)

The toolbar popup uses a 600-pixel two-column control grid with content-driven height. Notices, the rules button and save status span both columns. Additional controls wrap into new rows; natural browser scrolling remains available when content exceeds the popup viewport.

## Virtualized ad wrapper sizing (1.28.5)

Hidden ad rows and their dedicated inner wrappers now retain a one-pixel measurement instead of only forcing the outer row to zero. This removes inner padding/height from the virtualizer measurement path without changing X-owned transforms or total list height. The supplied live markup showed hidden rows still reserving 661/743 pixels. Live verification is still required to establish whether X updates its cached offsets. Original dimensions are restored on disable or row reuse.

## Premium promotion hiding (1.28.6)

Hide advertisements also hides the Subscribe to Premium card when its heading and same-origin /i/premium_sign_up link occur in the same card. Dedicated single-child wrappers collapse too; shared sidebar containers are preserved. Ordinary posts, dialogs and the Premium signup page are excluded. The setting restores cards when switched off.

## Empty timeline placeholders (1.28.7)

Hide advertisements also collapses an indexed timeline row containing exactly one empty flex-column DIV after a one-second recheck. The supplied markup contained a 400-pixel slot with no post or ad marker. Rows with content, nested elements, roles or busy indicators are excluded; new content and disabling the setting restore dimensions. A tiny nonzero measurement is retained for X virtualizer updates, which still require live verification.

## On-demand follower review

Refresh count beside an account in Muted accounts or a location detail list requests only that account’s current follower count. It verifies the returned numeric ID, updates the local count/date even if unchanged, and preserves the previous count on failure. The action uses the signed-in X session and shared request spacing/cooldowns; it never starts a bulk sweep or changes mutes. Counts and observation dates remain excluded from the bundled/exported account-location directory. Counts also fill normally when X provides them during browsing or location/mute-list responses.

## Flag emoji rendering

Account display-name links render supported, isolated pairs of Unicode regional-indicator characters using locally bundled Twemoji flags. Ordinary ASCII letters and typed small caps are not converted. Runs containing more than two indicators, including USES and adjacent flags without a separator, are intentionally left unchanged. Runs split across nested text spans are checked as a whole; pairs split across separate text leaves are left unchanged. Existing emoji images and country-code badges are preserved. Original Unicode remains in the DOM for copying; no external image requests are made.

## Date-based mute review

Dashboard → Muted accounts by date switches between verified tool mutes and all currently recorded mutes. Choose year (12 calendar months including this month), month (30 days), 14 days or week (7 days). Click a nonempty date/month bar for a paginated account list with country/region filters, follower review and unmute actions. Undated mutes have a separate list. Dates use the local timezone and existing recorded mute/reconciled-attempt dates; no new X requests occur merely by viewing charts. This shows current mute membership, not a complete historical log of accounts later unmuted.

## Adaptive location lookup pace

Normal location queries and muted-list location enrichment share the learned five-second location target, increased by one second after each location HTTP 429. They read their own quota headers and wait for an explicitly exhausted quota to reset. Missing headers do not add a separate pacing fallback. A five-second worker timer can service queued work while active; Chrome alarms recover sleeping workers, so actual throughput can be lower. HTTP 429 cooldowns are unchanged and cannot be shortened by this feature. Cache status shows the last observed pace and quota source. Follower requests and mute operations keep their separate existing guards; follower endpoint performance is not used to infer location capacity.

## Reusing follower facts from existing requests

Location, mute-list, mute/unmute and mute-state responses share a numeric-ID-validated follower collector. Counts are captured only when X actually supplies them; missing fields do not erase earlier observations, and conflicting/unsafe counts are ignored. This adds no profile requests. A mute recorded today may use an older or bundled location with no follower count. The location query does not explicitly request the separate profile query’s fields; Unknown can remain until X supplies metrics during browsing/actions or the user requests Refresh count.

## Automatic missing follower counts

After an account is processed by the location/rule pipeline or mute-location enrichment, an absent follower count queues a separate profile request. Known counts (including zero) are skipped; a persistent numeric-ID key deduplicates encounters across tabs and users. Counts arriving from ordinary responses cancel redundant queued work. This does not scan the entire cache on installation. Explicit Refresh count still requests a current value. Shared request slots serialize automatic work and honor X cooldowns; due account processing runs first, and auxiliary discovery/follower work alternates in the available gaps; profile responses use their own quota headers, with a five-second floor and configured 10-second fallback. Network errors retry up to three times with backoff; account-specific failures are retained without endless re-queueing, and authentication/route errors pause follower work. Cache status reports pending counts and failures. Resume preserves quota deadlines. HTTP error messages now identify the failing operation; 404 is not treated as rate limiting.

## Mute-state 404 fallback

If friendships/show.json returns HTTP 404, the tool can read relationship_perspectives.muting from an ID-verified UserByScreenName profile response. A successful fallback is remembered locally, avoiding the failed route on later checks. Other errors do not silently switch transports. Preflight, post-write verification, unmute confirmation and reconciliation share this read path; absent, conflicting or mismatched state never counts as success. Profile counts in these responses are reused. Existing paused jobs require Resume after reloading; this does not assert that every account-specific 404 means the endpoint is globally retired.

## Completed rule evaluations

Repeat encounters reuse a compact per-viewer/account decision under the current location rules, aliases, custom locations, connection-source setting and missing-location action. Ordinary sightings do not recreate a completed queue entry. Rule changes, explicit rechecks/retries, changed cached location facts or local exception/mute-state changes invalidate the applicable decision. Cached accounts with no matching rule, a protected exception or an already recorded mute can settle locally even while network processing is paused. Existing redundant queue entries are pruned on restart/drain. Unfinished actions remain queued. This does not repeat valid location lookups or suppress the separate deduplicated missing-follower queue. The settings tab is titled xflushx — Settings & Dashboard.

## Unavailable and changed-handle accounts

Unavailable profiles and profiles that cannot be bound to the cached numeric ID receive a separate local availability record. Their last-known location remains cached; they are excluded from Needs attention and automatic mute/follower queues, without being counted as successfully muted. The UI distinguishes an X-reported unavailable profile from an unverified/changed handle and does not infer deletion from HTTP 404 alone. A mute-write 404 triggers an ID-verified profile check: only account-specific unavailability can leave the queue without a global pause; a valid profile or failed query transport preserves the endpoint error. Explicit Re-check rules allows a new attempt; a newly detected handle for the same numeric ID clears the stale availability record. Prior combined profile-ID failures and mute-target 404s migrate to unverified availability, preserving history; a matching most-recent account-specific pause can be cleared without bypassing cooldown deadlines.

No location settings are inside Regions & countries, below the geography list. Cached missing-location accounts with an explicitly observed Government verification type have a separate government / gray-check group. Missing verification metadata stays unclassified. This does not exempt government accounts from your missing-location rule and makes no additional classification requests.

## Update assistant
The popup’s Check for updates button opens version information and step-by-step installation instructions. GitHub’s main-branch manifest is checked once daily, with catch-up on browser startup. Download and installation stay manual: replace the contents of the original extension folder, reload the existing installation, and refresh X. Do not remove the extension if you want to retain its local data.

Muted-account lists and dashboard detail views include a Mute origin filter. Tool mutes — verified selects confirmed tool-attributed mutes; older records and other/uncertain origins can be reviewed separately. Origin filters combine with the existing search, location, date and follower controls.

## Restore mutes after removing rules
In Rules, below the No location explanation, select your X account and choose Preview accounts to restore. Review and confirm the eligible confirmed tool mutes. The persistent queue unmutes gradually, respects shared rate limits, and rechecks current rules before every operation. Missing or incomplete location data and other origins are excluded. Stop or resume the queue from the same section. Restoring does not create permanent allow exceptions; later rules may mute these accounts again.

Bulk restoration targets one account per 10 seconds while the background worker is awake. Chrome alarms recover pending work if it sleeps; browser scheduling, other queued requests and X cooldowns can extend the interval. Existing request deadlines are never shortened.

If a bulk unmute returns 404, a numeric-ID-verified profile check distinguishes an already-unmuted account, an unavailable or changed-handle profile, and an unresolved endpoint failure. Unavailable targets are reported separately and do not stop the queue; they are never falsely marked restored or definitively deleted. An existing queue paused on destroy.json 404 gets one automatic recovery attempt after upgrade.

## Share a 24-hour summary
The Share activity tab includes Copy dashboard image, Copy post text and Download PNG. Exports use the selected viewer’s locally recorded tool-attributed mutes dated in the rolling last 24 hours, excluding accounts now unmuted. Country and broad-region counts are separate; unmapped/missing labels are shown separately. No handles, viewer IDs, credentials or rules are exported. Records may be overwritten by later account actions, so this is not a full historical activity log. Nothing is posted automatically.

Share activity also counts unique accounts encountered or evaluated in the last 24 hours. The 100% bar represents completed outcomes only, with Not muted on the left and Muted on the right. Pending and failed/unavailable accounts are reported separately. These outcomes use current local state; they are distinct from the new tool-mute activity totals. Repeat encounters refresh a local last-seen timestamp at most once per minute without repeating a location request. Older records fall back to their first encounter or latest evaluation time.

Share to X copies the dashboard PNG and opens a new X post draft with the edited caption. Paste the image into the draft, verify the signed-in X account, then review and post manually. It does not upload media or publish a post automatically. If clipboard access fails, no draft is opened; use the separate copy/download controls.

The share image combines countries and explicitly marked region-only labels in two equal-height top-eight tables: last 24 hours and all-time retained tool-mute records. Share percentages use the full period total, including locations outside the top eight. All-time totals include currently muted, retained tool-attributed records, including undated records. Restored accounts, newer confirmed unmutes and accounts absent from a newer complete mute sync are excluded, as are legacy/uncertain origins.

### Region tag abbreviations

These abbreviations affect tags, hover details, and post screenshots only; mute rules and geographic membership are unchanged. Country codes take precedence whenever the cached value identifies a country. Southern Asia uses **SHT**. Custom or unrecognized regions without a defined code retain XX.

| Region | Tag |
| --- | --- |
| Africa | AFR |
| Northern Africa | NAF |
| Sub-Saharan Africa | SSA |
| Eastern Africa | EAF |
| Middle Africa | MAF |
| Southern Africa | SAF |
| Western Africa | WAF |
| Americas | AMR |
| Latin America and the Caribbean | LAM |
| Caribbean | CAR |
| Central America | CAM |
| South America | SAM |
| Northern America | NNA |
| Asia | ASA |
| Central Asia | CAS |
| Eastern Asia | EAS |
| South-eastern Asia | SEA |
| Southern Asia | SHT |
| Western Asia | WAS |
| Europe | EUR |
| Eastern Europe | EEU |
| Northern Europe | NEU |
| Southern Europe | SEU |
| Western Europe | WEU |
| Oceania | OCE |
| Australia and New Zealand | ANZ |
| Melanesia | MEL |
| Micronesia | MIC |
| Polynesia | POL |
| North America | NAM |
| Australasia | AUL |


## Lookup status and cached accounts

Lookup status and Cached accounts are separate collapsible panels. The collapsed status summary includes the pending count and queue state. Cache search and queued-account search are independent. Missing location tags use --, and web interface sources use WEB.

## Reply discovery

Reply discovery is explicitly started from its settings tab. It scans currently recorded muted accounts' available posts, then verified reply authors, using the existing location rules and Always allowed exceptions. Newly found authors enter the normal persistent lookup queue; cached locations and completed rule decisions are reused. The initial source list is fixed rather than recursively expanding to every newly muted author. X can omit replies or historical posts.

The request formats are learned from normal X browsing. Account posts supports UserOriginalsTimeline and legacy UserTweets; post replies uses TweetDetail. If setup is missing, visit a profile's Posts tab and open an ordinary public post. Templates retain the query format, not cookies or authorization headers. Requests share the normal queue's request slots and X cooldowns. Normal discovery targets 10 seconds; the optional two-hour speed trial adapts toward a five-second floor after successful requests. These are configured targets bounded by observed quota headers, not guarantees about X's limits.

Metrics separate new-to-cache and previously cached authors, current rule assessments, and confirmed new tool mutes. A prior cache entry can itself have failed. Mute credit excludes accounts already muted at discovery and accounts subsequently restored. Safe response diagnostics contain structure and IDs rather than post text, response bodies, or authentication values.

### Validated thread results

The temporary single-thread validation panel has been retired. On upgrade, its saved verified reply authors are transferred once into the normal processing queue. Cached decisions and Always allowed exceptions are respected; no additional thread scans are made during this transfer. Transfer progress is retained across reloads, and the saved test records are removed only after every author is submitted or safely skipped. Keep the same X account signed in with automatic muting enabled for the transfer to finish. A short transfer summary remains in Reply discovery.

The parser reads modern reply_to_results parent IDs as well as legacy parent IDs. A matching conversation_id_str proves membership in a root thread; it is not substituted for the direct parent. [X documents the conversation ID as the original post ID shared by replies at every depth](https://docs.x.com/x-api/fundamentals/conversation-id). Quoted posts and conflicting numeric identities are excluded. Selecting a reply rather than the root requires a verified parent chain to that selected post.

Version 1.39.6 resets discovery timeline/post checkpoints created by the older parser and leaves the broad scan paused until explicitly resumed. Previously scanned source timelines are replayed from their first page so their posts can be rediscovered. Historical request counts remain recorded; location cache, mute records, rules, exceptions and the normal lookup queue are preserved. Recovery writes replacement checkpoints before removing obsolete ones and runs once per job.

### Refresh after extension reloads

Reloading or updating an unpacked extension invalidates the extension connection in already-open X tabs. Refresh all open X tabs after reloading the extension. The content script stops stale observers and displays a Refresh tab prompt rather than repeatedly throwing errors. Persisted queues remain saved; detections not yet delivered from an invalidated tab require a fresh page detection.

Discovery pauses now retain their time, source and affected task in a bounded history. Copy latest response diagnostic includes these details, recent issues, pending-page count and shared cooldown state even before any response has been captured. Earlier blank pauses cannot be attributed retrospectively.

The unlimitedStorage permission supports large local account caches and discovery backlogs beyond Chrome’s default 10 MB storage.local quota. The capacity guard checks the granted permission rather than the unchanged QUOTA_BYTES constant. On upgrade, jobs paused specifically by the old storage guard resume automatically after the permission is available; manual and error pauses remain paused. Cache entries and pending work are preserved. Actual storage-write errors remain errors and are not bypassed.

Version 1.40.0 separates location, follower-profile, mute-action and discovery deadlines from a shared five-second minimum gap. Location quota waits no longer block unrelated operations, and ready account processing has first priority. A cached mute waiting for its own 30-second action interval does not hold up an eligible new location lookup. Discovery continues without a queue-size cap. Server 429 cooldowns remain global and cannot be shortened. Normal discovery targets and per-operation quotas remain enforced. The one spare request and 2% location/profile timing margin are configurable code policy, not requirements asserted by X. Existing pending accounts and cached locations are preserved; cached accounts are not looked up again. Chrome scheduling and actual server capacity can still lower observed throughput.

Version 1.40.1 avoids full-cache reads in routine cooldown checks and per-account follower enqueue, and prevents a later deadline from postponing an earlier worker timer. Lookup status includes Copy lookup diagnostic: version, quota/endpoint deadlines, aggregate queue counts, bounded recent scheduler timings and aggregate throughput. Timings distinguish account-queue, discovery, follower and restoration phases plus timer lateness; they contain no target handles or credentials. Rolling 15-minute/hour counters include earlier versions until their entries age out.

Version 1.40.2 checks endpoint eligibility before reading session cookies, reuses each origin’s session within a queue pass, and coalesces overlapping scheduler wake requests. On browsers supporting storage.local.getKeys, queue/scheduling snapshots load pending-work records and their associated cached facts instead of unrelated account histories; inactive restoration avoids a full database read. Older browsers retain the full-read fallback. Eligible near-term wakeups are no longer rounded to a five-second scheduling floor; the shared five-second request gap and per-endpoint quotas remain enforced.

Version 1.40.3 adds a recorded-mute-date bar chart to country and region map popups, with 7-day, 30-day and 12-month views. It counts currently muted encountered accounts matching the selected map location source; restored accounts are excluded and missing dates are reported separately. All chart calculations remain local.

X OverCapacity responses and HTTP 503 are treated as temporary server unavailability, separately from HTTP 429 quotas. Automatic retries start with a configured two-minute delay and back off to fifteen minutes; a longer Retry-After value is honored. The cooldown survives extension reloads, preserves pending lookup/mute/discovery/restoration work, and recovers legacy OverCapacity pauses without clearing successful cache entries. Authentication and unrelated errors retain their existing handling.

Version 1.40.4 adds the requested stepped location pacing trial: start at five seconds, increase by one second per actual location HTTP 429, observe the full cooldown, then resume at the learned interval. That interval persists across reloads and does not increase for follower/discovery 429s or OverCapacity responses. An explicit zero-remaining quota still waits for reset. Rate-limited accounts stay queued through housekeeping; legacy affected accounts can be restored to the queue at cooldown recovery. No location cache reset is required.

The queued-accounts card estimates remaining location-lookup time from recent successful completions, excluding already cached rule/mute work. It includes a known active cooldown, withholds estimates for paused/insufficient samples and notes that new arrivals can extend the estimate. It is an estimate for the current location backlog, not a guarantee of total future queue completion.

Version 1.40.5 caps the location-backlog ETA rate at the lower of recent measured completions and the estimated sustained quota capacity. For the observed 50-request/15-minute window this is 200 per hour. Short bursts remain visible in actual progress but do not shorten the forecast beyond the quota ceiling. Endpoint windows start with a conservative 15-minute assumption and are refined from observed reset intervals; explicit 24-hour quotas can impose a lower ceiling. No request pacing changes are made by this estimate correction.

### Location accuracy warnings

New location lookups retain X’s `about_profile.location_accurate` boolean when supplied. In Rules, enable **Mute accounts with X’s location accuracy warning** to apply your normal automatic mute flow and Always allowed exceptions to successful responses where this value is explicitly false. Missing metadata is unknown, not a warning. Existing cached locations are preserved; no historical rescan is started. This is a location reliability warning, not proof of VPN use.

The dashboard’s muted-by-date chart shows an immediate country/region bar-chart breakdown on hover or keyboard focus. Breakdowns use the same current mute membership, origin filter and local date boundaries as the date bars; clicking a date still opens its account list.

Version 1.40.7 keeps date-chart popups open during background work. Dashboard refreshes are coalesced, irrelevant scheduler writes are ignored, and pending updates are applied after the popup closes. Placement avoids the hovered date column, including near viewport edges; the popup remains scrollable.

## Experimental local companion

See [companion setup](companion/README.md) for a standalone lightweight LAN dashboard and mobile URL inbox. Optional, read-only snapshot export/import does not change the existing X request worker or rules. This preview is not a replacement for Chrome.

### Large-queue performance (1.40.8)

The queued account table renders only when expanded, up to 200 rows per page. Searches cover the complete queue. Closing the cached-account section clears its rendered groups; hidden Rules tabs defer background refreshes, and automatic refreshes are coalesced with one database read at a time. Existing records are not deleted.

The optional **Prioritize account lookups and mutes** checkbox defers reply discovery and follower enrichment on scheduler cycles that advance account work. When account work cannot proceed, auxiliary jobs can still run subject to their existing scheduling rules. This does not change request quotas, cooldowns or the five-second target; uncheck to restore the previous mixed-work scheduling.

Version 1.40.9 also defers automatic mute-history location enrichment after successful core work in priority mode, uses a narrow scheduler recheck instead of immediately scanning all queues again, and checks for active history enrichment jobs before reading their data. Regular scheduling resumes if core work cannot proceed. Existing jobs, request gates and cooldowns are preserved.

Version 1.40.10 reduces settings-page overhead: collapsed cache KPI refreshes read only relevant storage records, background UI updates are coalesced to 15 seconds, hidden restoration panels avoid reads, and unmapped account deduplication uses sets. Account lookup pacing and stored data are unchanged.

### Companion branch 1.40.11: resource use and queue housekeeping

Active settings views now read only the record families required for their existing metrics; discovery task payloads and worker telemetry are excluded. Muted-account rows and action handlers are built only inside expanded origin/country/date groups. Collapsing a parent or leaving the muted tab releases those rows while preserving expansion choices. The rules cache tree is released when leaving its tab. No cached facts, queues, rules or mute records are deleted by these view changes.

Completed cached decisions are committed in batches of up to 100 before their pending entries are removed. A 5,000-account no-op settlement requires 101 storage calls rather than 10,001. Queue scheduling finds deadlines without sorting the entire account backlog a second time. These changes reduce local housekeeping costs; endpoint spacing, quota cooldowns, normal queue priority and network rate limits are unchanged.

For Pi-to-X connectivity, see `companion/diagnose_x.py`. The companion on this branch remains a dashboard/snapshot service, not an authenticated standalone X worker. The Shill Index remains deferred.

### Companion branch 1.40.12: standalone request diagnosis

Adds an isolated, single-account location probe with an explicit read-only browser request template and bounded, redacted failure reporting. It preserves all 1.40.11 memory/queue improvements and the current companion service. The template supports the observed api.x.com AboutAccountQuery host/path/query and logged-in Relay flag; no authentication workaround, automatic retry or background Pi processing is introduced. See companion/README.md for offline checks and operator-run validation. Direct authentication is not considered verified until a live response passes the numeric account-ID check.

### Companion branch 1.40.13: durable Pi location batches

Adds explicit export/import for pending location lookups, persistent browser-to-Pi ownership, an independently resumable location-only Node worker, quota/cooldown persistence, crash review, and validated idempotent merging into the existing cache. Original Chrome jobs remain until normal rule processing completes. Existing successful cache facts, exceptions, rules, dashboard designs and companion SQLite data are retained. The worker does not issue mute actions; Chrome applies current rules after results are imported. [Deployment and operation](companion/PI-LOCATION-WORKER-GUIDE.md). No automated LAN queue synchronization or Shill Index work is included.

### Companion branch 1.40.14: companion worker controls

The Pi companion dashboard can import queue files, adopt existing CLI batches, start/pause/resume/stop its location worker, show live progress and quota/cooldown cards, list latest review accounts, and download partial/completed result files after stopping. Existing Chrome 1.40.13 queue handoffs remain compatible. Worker checkpoints and journals are retained. The API exposes only fixed authenticated actions and sanitized counts; credentials remain on the Pi. Three-second worker polls read small progress files and do not rebuild share canvases or scan full queues. A one-time companion update/restart is needed; routine operation then uses the dashboard. See [companion controls](companion/GUI-WORKER-GUIDE.md).

### Companion branch 1.40.15: bounded response diagnostics

Adds a companion Copy lookup diagnostic action and saved per-failure HTTP/parser/response-shape metadata. Older paused batches can identify the last journal account without another X request. Raw response bodies, arbitrary messages and credentials are excluded. This improves diagnosis; it does not guess deletion, silently skip unexpected responses or classify them as no-location. Existing batch/cache/queue formats are unchanged.

### Companion branch 1.40.16: account-scoped missing-profile review

The observed HTTP200 JSON response for one queued handle contained data but no expected user container or account identity. That exact shape now becomes a review item instead of blocking the entire batch or being treated as no-location. An exact saved failure can be migrated from the last deferred journal entry without repeating its request. Three consecutive missing profiles pause the batch with the third account still pending, guarding against a broad API schema problem. Existing cached results, original Chrome jobs, exceptions and result-import compatibility are retained.
