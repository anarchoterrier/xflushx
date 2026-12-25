import importlib.util
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('export_pi_locations', Path(__file__).with_name('export-pi-locations.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class LocationExportTests(unittest.TestCase):
    def test_only_location_facts_and_committed_wal_data_are_exported(self):
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / 'companion.sqlite'
            with closing(sqlite3.connect(database)) as db:
                db.execute('PRAGMA journal_mode=WAL')
                db.execute('CREATE TABLE aux_cache(user_id TEXT PRIMARY KEY,handle TEXT,status TEXT,label TEXT,via TEXT,checked_at INTEGER,accuracy INTEGER,source TEXT)')
                db.execute('CREATE TABLE engine_config(viewer TEXT, policy TEXT)')
                db.execute('CREATE TABLE aux_config(body TEXT)')
                db.execute("INSERT INTO engine_config VALUES('1','private-policy')")
                db.execute('INSERT INTO aux_config VALUES(?)', (json.dumps(dict(viewer='2', token='private-token')),))
                db.executemany('INSERT INTO aux_cache VALUES(?,?,?,?,?,123,0,?)', [
                    ('1', 'Own', 'known', 'Germany', 'Web', 'private'),
                    ('2', 'OtherOwn', 'known', 'France', 'Web', 'private'),
                    ('10', 'Example', 'known', ' Algeria ', 'Web', 'pi'),
                    ('11', 'Missing', 'missing', '', 'Web', 'pi'),
                    ('12', 'Failed', 'failed', 'India', '', 'pi'),
                    ('13', 'bad-handle', 'known', 'India', '', 'pi'),
                    ('14', 'Region', 'known', 'Africa', '', 'chrome'),
                ])
                db.commit()
                before = db.total_changes
                document, summary = module.export_locations(database)
                self.assertEqual(document, dict(schemaVersion=1, accounts=[
                    dict(userId='10', handle='example', label='Algeria', connectedVia='Web'),
                    dict(userId='14', handle='region', label='Africa', connectedVia=''),
                ]))
                self.assertEqual(summary, dict(exported=2, excludedOwnAccount=2, excludedInvalid=1))
                self.assertEqual(db.total_changes, before)
                self.assertEqual(db.execute('SELECT count(*) FROM aux_cache').fetchone()[0], 7)
                self.assertNotIn('private', json.dumps(document))


if __name__ == '__main__':
    unittest.main()
