# Chrome Web Store submission preparation

Prepared Dec 4, 2026. Draft materials only: no store item has been submitted or approved. This document describes the existing build; it does not change features or permissions.

## Listing text

Name: xflushx

Short description (also in manifest): Customize your X feed with location mute rules, account insights, ad and autoplay controls, clean links, and media tools.

Detailed description:

xflushx helps you customize your X/Twitter browsing experience and review the accounts in your feed.

- Choose country/region mute rules using X-reported Account based in labels and, when enabled, Connected via labels.
- Review cached account facts, follower counts, grouped mute history and local dashboards. Missing counts are fetched automatically for processed accounts; refresh an individual count on demand. Unmute an account and keep it allowed as a local exception.
- See cached country-code badges beside account names and location details in profile hover cards.
- Hide marked advertisements and prevent videos from autoplaying.
- Clean copied X links, use optional image/video/animation actions, and save a styled PNG of a selected post.
- Optionally discover account cards on search/list pages you browse.

Automatic muting, browse discovery and the media menu start off. Link cleanup, ad hiding and autoplay prevention start on. A bundled public account-location directory can reduce repeat location requests; it contains location facts, not another user's mute decisions. Your own rules determine what is muted.

Account facts, preferences and action history are stored in this browser. xflushx has no maintainer server or analytics service. Account requests go to X using your existing signed-in session; requested media comes from X's media services. Consult the privacy policy for full data handling and permissions.

Location labels and shared facts may be inaccurate or outdated and do not prove nationality or physical location. Country/group names include documented supplemental entries and custom display labels; they are not all official UN names. Follower counts are last observed. X can change its interfaces, and lookups may pause or become unavailable. Changing rules does not undo existing mutes. This is an independent project, not affiliated with or endorsed by X Corp. or Google. Download/reuse media only when authorized.

## Single-purpose explanation

User control and review of the X/Twitter browsing experience: feed filtering, account context and related post/media interactions, limited to X/Twitter and the required media/API hosts. This is the actual scope of the product, not an assertion that Google will accept this grouping. If review treats media tools as unrelated, scope or packaging may need to change.

## Permission justifications

Use the permissions/host table in PRIVACY.md for individual dashboard fields. It describes current access; no broader or future permissions are requested here. Explicitly explain cookies as runtime access to ct0/twid for X-authenticated operations, not access to arbitrary websites or sale of credentials. Describe downloads as image/video/animation/PNG output, not merely images. Explain alarms as queue/cooldown and reconciliation wakeups. Explain api.x.com as authenticated profile requests for missing-count enrichment, explicit individual refresh and ID-verified mute-state fallback.

## Data-disclosure worksheet

The extension handles authentication/session information, website content, account identifiers and browsed-account activity, even though it has no maintainer upload endpoint. Do not describe it as accessing no user data. Disclose local rules, viewer-scoped mute snapshots/exceptions/history, observed location/follower facts, background queues, passive identity extraction and the bundled public directory. Data used for screenshots/media actions is also within scope. The four-field baseline export is a user-selected file; inclusion in releases requires deliberate sharing/review, not an automatic upload.

Complete Google's current checkbox categories using their definitions at submission time. Distinguish access/processing, local retention, requests to X and data transferred to the maintainer. Do not automatically tick unrelated categories or certify no collection simply because storage is local. No advertising, sale, credit/lending use or unrelated-purpose transfer is intended. All executable code must stay packaged; network JSON/profile/media responses are data, not remote executable updates.

## Reviewer instructions

Install the ZIP with manifest.json at its root. Open X with a test account controlled by the reviewer and refresh the page. The toolbar opens settings and Manage mute rules opens the options page. Core feed features require a signed-in X session and loaded posts. Demonstrate muting only on an account the reviewer is comfortable muting, or inspect matching locally without enabling automatic muting. Use Unmute & keep allowed to reverse a test mute and preserve an exception. No paid subscription or xflushx service account is required. Do not submit a personal X password or session cookie in public listing materials.

## Administrative items still requiring completion

- Register the publisher, enable two-step verification and choose the accurate Trader/Non-Trader classification.
- Provide a real verified project contact email and publisher name. No contact identity is invented in these files.
- Host the finalized privacy policy at a stable public URL and enter it in the dashboard. The repository document has been updated locally but not published.
- Prepare required store icon and listing screenshots with non-sensitive sample data; avoid suggesting affiliation or using private histories as examples.
- Build the extension-only ZIP, review dashboard data declarations and permission explanations, and choose distribution settings.
- Maintain a public GPLv3 source link corresponding to the submitted binary; retain LICENSE and NOTICE materials when packaging.
- Complete the functional review below before submission. No claim of guaranteed approval or live verification is made.

## Functional issues remaining

1. Media permissions/authorization: inspect actual download paths against the store prohibition on unauthorized copyrighted downloads and access-control circumvention. A disclaimer alone cannot establish compliance. Feature restriction or separation may be necessary depending on the review.
2. Runtime validation: confirm recent virtualized ad-row collapse, popup layout, profile labels, screenshot menus and muting/unmuting in a signed-in browser; mock tests do not establish live behavior. Establish useful behavior/error messages when X changes its private interfaces.
3. Security/permission review: verify message boundaries, credential handling and minimum host/permission scope for the exact submitted package. Current permissions are unchanged by this administrative update.

Single-purpose acceptance and final dashboard disclosures remain review judgments, not verified outcomes. No feature removal is assumed necessary solely because several related X features exist.

Update checker: api.github.com host access reads only the public xflushx manifest once daily or on user request. No remote code is executed; downloads and installation remain user initiated.
