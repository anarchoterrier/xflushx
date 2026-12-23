# xflushx companion (experimental phase 1)

A local, single-viewer dashboard snapshot and manual submission inbox. Python 3.9+ standard library and SQLite; no Node, Chromium, Docker, or external dependencies on the Pi. No authenticated X processing, remote rule writes, or automatic inbox draining in this phase. The desktop extension remains the source of truth. Submitting URLs does not fetch them.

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
SQLite stores only a bounded, validated aggregate snapshot and manually submitted profile/post URLs and review timestamps. The extension does not send its storage dump, target IDs, handles or cookies as part of snapshots. Rule and location labels may be personal; keep the server private. Token lives in browser tab memory; no hardcoded secret. Manual export requires no additional Chrome host permission; automatic sync requires explicit optional permission for the chosen private host. No remote requests are issued by the server.

Stop the service before copying its SQLite file to a private NAS backup. Test memory and storage headroom before configuring persistent startup. Run `python3 -m unittest discover -s companion -p 'test_*.py'` and `node tests/test-companion-model.cjs` to validate the phase-one implementation.
