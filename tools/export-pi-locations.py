#!/usr/bin/env python3
"""Export only public location facts from a running Pi's cache, read-only."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile


def service_database():
    result = subprocess.run(
        ['systemctl', 'show', 'xflushx-companion.service', '--property=MainPID', '--value'],
        capture_output=True, check=True, text=True, timeout=10,
    )
    pid = result.stdout.strip()
    if not pid.isdecimal() or int(pid) <= 0:
        raise ValueError('Companion service is not running. Supply --db PATH instead.')
    args = Path('/proc', pid, 'cmdline').read_bytes().decode('utf-8').split('\0')
    for index, value in enumerate(args):
        if value == '--db' and index + 1 < len(args):
            database = Path(args[index + 1]).expanduser()
            break
        if value.startswith('--db='):
            database = Path(value[5:]).expanduser()
            break
    else:
        raise ValueError('Cannot find companion database. Supply --db PATH instead.')
    return database if database.is_absolute() else Path('/proc', pid, 'cwd').resolve() / database


def export_locations(database):
    # mode=ro includes committed WAL data without creating or migrating tables.
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True, timeout=15)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('BEGIN')
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'aux_cache' not in tables:
            raise ValueError('This database has no Pi location cache.')
        own = set()
        if 'engine_config' in tables:
            own.update(str(row[0]) for row in db.execute('SELECT viewer FROM engine_config'))
        if 'aux_config' in tables:
            for (body,) in db.execute('SELECT body FROM aux_config'):
                own.add(str(json.loads(body).get('viewer', '')))
        accounts = []
        skipped_own = skipped_invalid = 0
        for user_id, handle, label, via in db.execute(
            "SELECT user_id,handle,label,via FROM aux_cache WHERE status='known' ORDER BY length(user_id),user_id"
        ):
            if user_id in own:
                skipped_own += 1
                continue
            if not (isinstance(user_id, str) and re.fullmatch(r'[0-9]{1,25}', user_id)
                    and isinstance(handle, str) and re.fullmatch(r'[A-Za-z0-9_]{1,15}', handle)
                    and isinstance(label, str) and label.strip() and len(label) <= 160
                    and isinstance(via, str) and len(via) <= 160):
                skipped_invalid += 1
                continue
            accounts.append(dict(userId=user_id, handle=handle.lower(), label=label.strip(), connectedVia=via.strip()))
    return dict(schemaVersion=1, accounts=accounts), dict(
        exported=len(accounts), excludedOwnAccount=skipped_own, excludedInvalid=skipped_invalid,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', type=Path, help='Optional database path; otherwise find the running companion service.')
    parser.add_argument('--out', type=Path, default=Path.home() / 'xflushx-location-baseline.json')
    args = parser.parse_args()
    temporary = None
    try:
        database = args.db.expanduser() if args.db else service_database()
        destination = args.out.expanduser().resolve()
        if destination == database.resolve() or destination in (
            Path(str(database.resolve()) + '-wal'), Path(str(database.resolve()) + '-shm'),
        ):
            raise ValueError('Choose an output file separate from the database.')
        document, summary = export_locations(database)
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', newline='\n',
                                         dir=destination.parent, prefix='.xflushx-export-', delete=False) as output:
            temporary = Path(output.name)
            json.dump(document, output, ensure_ascii=False, indent=2)
            output.write('\n')
        os.replace(temporary, destination)
        print(json.dumps(dict(ok=True, **summary, output=str(destination)), indent=2))
    except (OSError, ValueError, sqlite3.Error, subprocess.SubprocessError):
        # Do not print raw database/configuration contents or subprocess errors.
        print(json.dumps(dict(ok=False, error='Export failed. Check the running companion service or supply --db PATH; choose a writable output file.')))
        return 1
    finally:
        if temporary and temporary.exists():
            temporary.unlink()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
