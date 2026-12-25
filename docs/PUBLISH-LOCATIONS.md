# Publish discovered account locations

In Pi companion mode, export from the Pi so the list includes its latest completed lookups, even if Chrome is still catching up. Processing can continue during this read-only export.

The export contains **account ID, handle, account location and connection source** only. It excludes your signed-in account, mute decisions, rules, exceptions, encounters, follower counts, timestamps and authentication. Accounts without a returned location, failed lookups and pending jobs are excluded. Regional labels and `Web` connection sources are preserved. These are X-reported locations, not independently verified locations.

## From Windows PowerShell

Run all three commands on your **Windows PC**, not inside the Pi SSH shell. Adjust the repository path, SSH user and Pi address for your installation. Enter any SSH password only in your own terminal.

```powershell
scp 'C:\Users\felip\OneDrive\Documents\GitHub\xflushx\tools\export-pi-locations.py' donkeykong@192.168.178.56:
ssh donkeykong@192.168.178.56 'python3 ~/export-pi-locations.py --out ~/xflushx-location-baseline.json'
scp donkeykong@192.168.178.56:xflushx-location-baseline.json "$env:USERPROFILE\Downloads\xflushx-location-baseline.json"
```

The second command reports `ok: true` and the number exported. The third places the finished file in your Windows Downloads folder. No service restart or queue handoff is needed.

The script finds the database used by `xflushx-companion.service`. For a different service or a stopped server, supply its database path with `--db /path/to/companion.sqlite`.

## Review and publish

Open `xflushx-location-baseline.json` locally. Its top-level fields should be `schemaVersion` and `accounts`; each account should have exactly `userId`, `handle`, `label` and `connectedVia`.

For a standalone public list, open the desired GitHub branch, choose **Add file → Upload files**, upload the reviewed JSON and commit it. The list identifies public accounts and their X-reported locations; publish it only if you intend those facts to be public. Do not upload a full companion database, processing setup, Chrome storage dump or credential file.

To include the list as xflushx's preloaded location data, use the existing baseline packager after reviewing the export:

```powershell
node tools/bundle-baseline.cjs "$env:USERPROFILE\Downloads\xflushx-location-baseline.json"
```

The current extension baseline loader accepts up to **50,000 accounts**. The Pi exporter has no such account limit. If the export exceeds 50,000, publish it as a standalone directory/list first; extend and test the loader's capacity before bundling the entire list. Do not silently truncate it. Review the generated parts and manifest, bump the extension version, test, then publish the updated baseline.

For full Chrome mode without a Pi, use **Rules → Preloaded account locations → Export my account locations** instead.
