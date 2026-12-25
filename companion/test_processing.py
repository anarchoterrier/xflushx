import json
import os
import sqlite3
import tempfile
import time
import threading
import unittest
from pathlib import Path
from worker_control import WorkerControl,WorkerError
from processing_control import ProcessingControl,ProcessingImport
from unittest.mock import patch

class TestPiProcessing(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name);self.db=sqlite3.connect(':memory:');self.worker=WorkerControl(self.root/'state',self.root/'code',self.root/'private-not-read.json',node='unused-node');self.control=ProcessingControl(self.db,self.worker,'http://127.0.0.1:8765','synthetic-local-token-00000000000000')
        self.pack=dict(schema=1,kind='xflushx-pi-processing',token='synthetic-processing-token-0001',viewer='99',createdAt=1,cache=[dict(userId='1',handle='source',status='known',label='India',connectedVia='Web',checkedAt=1),dict(userId='2',handle='cached',status='known',label='Japan',connectedVia='Web',checkedAt=2)],profiles=[dict(userId='1',followersCount=100,observedAt=1)],followers=[dict(userId='3',handle='pending')],exceptions=['4'],seeds=[dict(userId='1',handle='source',mutedAt=1,tool=True,basedLabel='India',viaLabel='Location unavailable',regionLabel='Southern Asia')],tasks=[],relations=[],recipes={op:dict(operation=op,queryName=op,origin='https://api.x.com',path='/graphql/abcdef/'+op,queryId='abcdef',variables={'userId':'1'} if op=='UserTweets' else {'focalTweetId':'10'},features={},fieldToggles={}) for op in ('UserTweets','TweetDetail')})
        self.control.setup(self.pack)
    def tearDown(self): self.db.close();self.temp.cleanup()
    def test_configure_options_does_not_start_or_clear_work(self):
        before=self.db.execute('SELECT count(*) FROM aux_task').fetchone()[0]
        with patch('processing_control.subprocess.Popen') as launch:
            self.control.command(dict(action='configure',discoveryEnabled=False,followersEnabled=True))
            launch.assert_not_called()
        self.assertEqual(self.control.config()[1],'stopped');self.assertEqual(self.control.config()[2:4],(False,True))
        self.assertEqual(self.db.execute('SELECT count(*) FROM aux_task').fetchone()[0],before)
        self.db.execute("UPDATE aux_config SET state='running'");self.db.commit()
        self.control.command(dict(action='configure',discoveryEnabled=True,followersEnabled=False))
        self.assertEqual(self.control.config()[1],'running');self.assertEqual(self.control.config()[2:4],(True,False))
    def claim(self,op):
        self.db.execute("UPDATE aux_config SET state='running',next_slot=0");self.db.execute('UPDATE aux_op SET next_at=0,paused=CASE WHEN op=? THEN \'\' ELSE \'test-hold\' END',(op,));self.db.commit();return self.control.claim()['task']
    def complete(self,task,**body): return self.control.complete(dict(id=task['id'],lease=task['lease'],pacing=dict(nextAt=int(time.time()*1000)+10000,intervalMs=10000,quotas=[]),**body))
    def test_followers_receipts_and_privacy(self):
        task=self.claim('Followers');self.assertEqual(task['target'],'3')
        with self.assertRaises(WorkerError): self.complete(task,profile=dict(userId='9',followersCount=100,observedAt=2))
        self.complete(task,profile=dict(userId='3',followersCount=296,observedAt=2))
        self.assertTrue(self.complete(task,profile=dict(userId='3',followersCount=999,observedAt=3))['duplicate'])
        self.assertEqual(self.control.results()['profiles'][-1]['followersCount'],296)
        self.assertEqual(self.control.status()['tasks']['Followers']['done'],1)
        self.assertNotIn('private-not-read',json.dumps(self.control.status()))
    def test_reply_proof_across_pages_exceptions_and_cursors(self):
        timeline=self.claim('UserTweets');self.complete(timeline,posts=[dict(postId='10',userId='1',handle='source',parent=None),dict(postId='900',userId='8',handle='quoted',parent=None)],cursors=[])
        root=self.claim('TweetDetail');self.assertEqual(root['target'],'10')
        self.complete(root,posts=[dict(postId='10',userId='1',handle='source',parent=None),dict(postId='20',userId='2',handle='cached',parent='10',text='DO_NOT_STORE'),dict(postId='30',userId='3',handle='orphan',parent='40'),dict(postId='50',userId='4',handle='allowed',parent='10'),dict(postId='60',userId='6',handle='unrelated',parent='999')],cursors=['next','next'],profiles=[dict(userId='2',followersCount=12,observedAt=3)])
        self.assertEqual(self.control.status()['authors'],2)
        next_page=self.claim('TweetDetail');self.assertEqual(next_page['cursor'],'next')
        self.complete(next_page,posts=[dict(postId='40',userId='5',handle='parent',parent='10')],cursors=[])
        result=self.control.results();self.assertEqual({row['userId'] for row in result['authors']},{'2','3','5'})
        self.assertEqual(self.control.status()['previouslyCached'],1)
        self.assertEqual(self.control.status()['waitingLocations'],2)
        self.assertEqual(self.db.execute("SELECT count(*) FROM aux_task WHERE op='TweetDetail' AND target='10'").fetchone()[0],2)
        self.assertNotIn('DO_NOT_STORE',str(self.db.execute('SELECT body FROM aux_relation').fetchall()))
        self.assertEqual(self.control.accounts({'mode':'countries','labels':['India']})['total'],1)
    def test_cooldowns_operation_pause_and_checkpoint_merge(self):
        task=self.claim('Followers');until=int(time.time()*1000)+60000
        self.control.complete(dict(id=task['id'],lease=task['lease'],failure='rate-limited',pacing=dict(nextAt=until,intervalMs=11000,quotas=[])))
        self.assertIsNone(self.control.claim()['task']);self.assertTrue((self.worker.root/'shared-x-cooldown.jsonl').exists())
        self.assertEqual(self.control.status()['tasks']['Followers']['pending'],1)
        directory=self.worker.root/'batch-1';directory.mkdir();(directory/'progress.json').write_text('{}');record=dict(userId='7',handle='pi_user',status='known',label='Algeria',connectedVia='Web',checkedAt=100,locationAccurate=False)
        (directory/'journal.jsonl').write_text(json.dumps(dict(type='result',userId='7',record=record))+'\n')
        self.control.ingest_locations();self.control.ingest_locations();self.assertEqual(self.control.status()['cacheTotal'],3)
        self.assertEqual(self.db.execute("SELECT count(*) FROM aux_task WHERE op='Followers' AND target='7'").fetchone()[0],1)
        self.assertEqual(self.db.execute("SELECT accuracy FROM aux_cache WHERE user_id='7'").fetchone()[0],0)
        self.control.command({'action':'pause'});self.assertEqual(self.control.status()['state'],'paused');self.assertTrue(self.control.claim()['stop'])
    def test_discovered_locations_reuse_saved_batches(self):
        timeline=self.claim('UserTweets');self.complete(timeline,posts=[dict(postId='10',userId='1',handle='source',parent=None)],cursors=[])
        thread=self.claim('TweetDetail');self.complete(thread,posts=[dict(postId='10',userId='1',handle='source',parent=None),dict(postId='20',userId='3',handle='new_author',parent='10'),dict(postId='30',userId='5',handle='already_queued',parent='10')],cursors=[])
        directory=self.worker.root/'existing';directory.mkdir();(directory/'progress.json').write_text('{}');(directory/'batch.json').write_text(json.dumps(dict(kind='xflushx-location-work',jobs=[dict(userId='5')])))
        self.control.ingest_locations();self.assertEqual(self.control.status()['waitingLocations'],1)
        self.worker.code_root=Path(__file__).resolve().parent.parent;self.worker.script=self.worker.code_root/'companion/location-queue-worker.cjs';self.worker.node=os.environ.get('XFLUSHX_TEST_NODE','node')
        result=self.control.queue_locations();self.assertEqual(result['queued'],1);self.assertEqual(self.control.status()['waitingLocations'],0)
        self.assertTrue((directory/'batch.json').exists())
        with self.assertRaises(WorkerError): self.control.queue_locations()

    def test_setup_rollback_and_profile_template_validation(self):
        with self.assertRaises(WorkerError): self.control.setup(dict(self.pack,cache=[dict(userId='bad')]))
        self.assertEqual(self.control.status()['cacheTotal'],2)
        with self.assertRaises(WorkerError): self.control.profile_template({'url':'https://evil.test/graphql/abcdef/UserByScreenName?variables={}'})
        self.control.profile_template({'url':'https://api.x.com/graphql/abcdef/UserByScreenName?variables=%7B%22screenName%22%3A%22example%22%7D'})
        task=self.claim('Followers');self.assertEqual(task['recipe']['queryName'],'UserByScreenName')
        self.assertNotIn('screenName',task['recipe']['variables'])

    def test_background_import_progress_reconnect_and_rollback(self):
        database=self.root/'persisted.sqlite';db=sqlite3.connect(database)
        control=ProcessingControl(db,self.worker,'http://127.0.0.1:8765','synthetic-local-token-00000000000000');control.setup(self.pack)
        importer=ProcessingImport(database,control);ready=threading.Event();release=threading.Event();original=ProcessingControl.setup
        def held_setup(instance,value,progress=None):
            progress('cache',250,1000);ready.set();release.wait(5)
            return original(instance,value,progress)
        with patch.object(ProcessingControl,'setup',held_setup):
            accepted=importer.start(self.pack);self.assertEqual(accepted['state'],'running');self.assertTrue(ready.wait(2))
            self.assertEqual(importer.status()['processed'],250)
            with self.assertRaises(WorkerError): importer.start(self.pack)
            # Status reads use their own connection while the import has not committed.
            self.assertEqual(control.status()['cacheTotal'],2)
            release.set();importer.thread.join(10)
        self.assertEqual(importer.status()['state'],'complete');self.assertEqual(importer.status()['result']['cacheTotal'],2)
        self.assertEqual(ProcessingImport(database,control).status()['state'],'complete')
        importer.start(dict(self.pack,cache=[dict(userId='7',handle='new',status='known',label='Japan',connectedVia='Web',checkedAt=2),dict(userId='bad')]))
        importer.thread.join(10);self.assertEqual(importer.status()['state'],'failed')
        self.assertEqual(control.status()['cacheTotal'],2,'failed imports roll back all account changes')
        db.close()

    def test_explicit_source_priority_inherited_and_repeated_discovery(self):
        high=dict(self.pack['seeds'][0],priority=1)
        low=dict(userId='8',handle='no_location',priority=0,mutedAt=1,tool=True,basedLabel='Location unavailable',viaLabel='Web',regionLabel='Location unavailable')
        self.control.setup(dict(self.pack,seeds=[high,low],locationPriorities=[dict(userId='70',sourceId='1'),dict(userId='71',sourceId='8')]))
        token=self.pack['token'];now=int(time.time()*1000)
        # A newer high-priority author must precede an older no-location-source author.
        for user_id,source,found in [('30','8',now-2000),('31','1',now-1000)]:
            self.db.execute('INSERT INTO aux_author VALUES(?,?,?,?,?,?,?,?,?)',(token,user_id,'reply'+user_id,'100','10',source,found,0,0))
            self.db.execute('INSERT INTO aux_author_source VALUES(?,?,?)',(token,user_id,source))
        # Repeated discovery under a low-priority source does not erase the proven high source.
        self.db.execute('INSERT INTO aux_author_source VALUES(?,?,?)',(token,'31','8'));self.db.commit();self.control.write_priorities()
        priority=json.loads((self.worker.root/'location-priorities.json').read_text())
        self.assertIn('31',priority['priorities']);self.assertIn('70',priority['priorities']);self.assertNotIn('30',priority['priorities']);self.assertNotIn('71',priority['priorities'])
        self.worker.code_root=Path(__file__).resolve().parent.parent;self.worker.script=self.worker.code_root/'companion/location-queue-worker.cjs';self.worker.node=os.environ.get('XFLUSHX_TEST_NODE','node')
        result=self.control.queue_locations();batch=json.loads((self.worker.root/result['location']['batch']/'batch.json').read_text())
        self.assertEqual([row['userId'] for row in batch['jobs']],['31','30'])
        # Refreshing rules clears old priority assignments, without removing queued jobs.
        self.control.setup(dict(self.pack,seeds=[dict(high,priority=0),low]))
        self.assertEqual(json.loads((self.worker.root/'location-priorities.json').read_text())['priorities'],[])
        self.assertEqual(json.loads((self.worker.root/result['location']['batch']/'batch.json').read_text())['jobs'],batch['jobs'])

if __name__=='__main__': unittest.main()
