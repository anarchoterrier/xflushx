import json
import sqlite3
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import test_processing
from processing_control import PiEngine,ProcessingControl
from server import DashboardReadCache,fast_worker_status,ServerActivityTiming


class TestDashboardReadCache(unittest.TestCase):
    setUp=test_processing.TestPiProcessing.setUp
    tearDown=test_processing.TestPiProcessing.tearDown
    def prepare(self):
        self.control.setup(dict(self.pack,policy=dict(enabled=True,rules=[],missingLocationAction='allow')))
        file=self.root/'projection.sqlite';writer=sqlite3.connect(file);self.db.backup(writer)
        writer.execute('PRAGMA journal_mode=WAL');writer.execute('PRAGMA synchronous=FULL')
        control=ProcessingControl(writer,self.worker,'http://127.0.0.1:8765','synthetic-only-token-00000000000000')
        return file,writer,control

    def test_readonly_projections_preserve_models_and_data(self):
        file,writer,control=self.prepare();cache=DashboardReadCache(file,control)
        try:
            before=writer.total_changes
            state=cache._build('status');snapshot=cache._build('charts')
            self.assertEqual(state['worker']['total'],2);self.assertEqual(state['processing']['cacheTotal'],2)
            self.assertEqual(snapshot['dashboard']['total'],1)
            self.assertEqual(snapshot['dashboard']['verified'],1)
            self.assertEqual(snapshot['dashboard']['details']['events'][0]['at'],1)
            self.assertEqual(writer.total_changes,before)
            self.assertEqual(writer.execute('SELECT count(*) FROM aux_cache').fetchone()[0],2)
            self.assertEqual(cache.snapshot(),(None,False,False),'charts are not requested just by reading metadata')
        finally: cache.close();writer.close()

    def test_slow_chart_refresh_does_not_hold_writer_or_status_controls(self):
        file,writer,control=self.prepare();observer=ServerActivityTiming();cache=DashboardReadCache(file,control,observer)
        entered=threading.Event();release=threading.Event();original=PiEngine.snapshot
        def slow_snapshot(engine):
            engine.db.execute('SELECT count(*) FROM engine_account').fetchone()
            entered.set();release.wait(3)
            return original(engine)
        try:
            with patch.object(PiEngine,'snapshot',slow_snapshot):
                cache.start();value,pending,error=cache.snapshot(request=True)
                self.assertIsNone(value);self.assertTrue(pending);self.assertFalse(error)
                self.assertTrue(entered.wait(2))
                # The separate read transaction is still open; WAL must permit commit.
                writer.execute("UPDATE engine_config SET active=0");writer.commit()
                deadline=time.monotonic()+2
                while cache.status() is None and time.monotonic()<deadline: time.sleep(.01)
                self.assertIsNotNone(cache.status())
                server=SimpleNamespace(db=writer,processing=control,worker=self.worker,dashboard_cache=cache)
                with patch.object(control,'_running',return_value=True),patch.object(control,'status',side_effect=AssertionError('HTTP must not rebuild counts')):
                    state=fast_worker_status(server)
                self.assertEqual(state['state'],'pausing');self.assertFalse(state['engine']['active'])
                self.assertEqual(state['total'],2);self.assertFalse(state['statisticsPending'])
                release.set();deadline=time.monotonic()+2
                while cache.snapshot()[1] and time.monotonic()<deadline: time.sleep(.01)
                self.assertIsNotNone(cache.snapshot()[0]);self.assertFalse(cache.snapshot()[1])
        finally: release.set();cache.close();writer.close()

    def test_fresh_controls_and_quota_during_cache_warmup(self):
        file,writer,control=self.prepare();cache=DashboardReadCache(file,control)
        try:
            writer.execute('UPDATE engine_config SET active=1')
            writer.execute("UPDATE engine_op SET paused='rate-limited',next_at=12345,quota=? WHERE op='Location'",(json.dumps([dict(limit=50,remaining=0,reset=12345)]),));writer.commit()
            server=SimpleNamespace(db=writer,processing=control,worker=self.worker,dashboard_cache=cache)
            with patch.object(control,'_running',return_value=True): state=fast_worker_status(server)
            self.assertTrue(state['statisticsPending']);self.assertEqual(state['pauseReason'],'rate-limited')
            self.assertEqual(state['state'],'paused-error');self.assertEqual(state['quota'][0]['remaining'],0)
        finally: cache.close();writer.close()
