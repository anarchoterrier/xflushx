import json
import time
from unittest.mock import patch
import unittest
import test_processing
from processing_control import PiEngine
from worker_control import WorkerError


class TestExecutionEngine(unittest.TestCase):
    setUp=test_processing.TestPiProcessing.setUp
    tearDown=test_processing.TestPiProcessing.tearDown
    def install(self):
        value=dict(self.pack,policy=dict(enabled=True,rules=[dict(label='India',includeCountries=False)],missingLocationAction='mute'),pending=[dict(userId='8',handle='new_account')],encounters=[dict(userId='2',firstSeen=100,lastSeenAt=100)])
        self.control.setup(value);self.engine=PiEngine(self.control)
        self.db.execute('UPDATE engine_config SET active=1');self.db.execute("UPDATE aux_config SET state='running'");self.db.commit()
        return self.engine

    def evaluate(self):
        # Local evaluation can continue during a shared network cooldown.
        self.db.execute('UPDATE engine_config SET next_at=?',(int(time.time()*1000)+1000,));self.db.commit()
        task=self.engine.claim();self.assertEqual(task['operation'],'Evaluate')
        results=[dict(userId=row['userId'],checkedAt=row['checkedAt'],match=row['label']=='India' and any(rule['label']=='India' for rule in task['policy']['rules']),metadata=dict(based=dict(id='c356',label=row['label'],type='country'),matchedRule='India' if row['label']=='India' else '')) for row in task['rows']]
        self.engine.complete(dict(operation='Evaluate',revision=task['revision'],results=results))
        self.ready()

    def ready(self):
        self.db.execute('UPDATE engine_config SET next_at=0');self.db.execute('UPDATE aux_config SET next_slot=0');self.db.execute("UPDATE engine_op SET next_at=0,paused=''");self.db.commit()

    def test_replication_is_durable_and_encounters_are_not_fabricated(self):
        engine=self.install();cfg=engine.config();request=dict(owner=cfg['owner'],viewer='99',cursor=0,accounts=[dict(userId='9',handle='detected',at=1000,source='post-profile-link')])
        result=engine.exchange(request);again=engine.exchange(request)
        self.assertEqual(result['accepted'],['9']);self.assertEqual(result['updates'],again['updates'])
        self.assertEqual(self.db.execute("SELECT count(*) FROM engine_account WHERE user_id='9'").fetchone()[0],1)
        self.assertEqual(self.db.execute("SELECT first_seen FROM engine_account WHERE user_id='1'").fetchone()[0],0)
        self.evaluate();self.assertEqual(self.db.execute("SELECT first_seen,last_seen FROM engine_account WHERE user_id='2'").fetchone(),(100,100))
        with self.assertRaises(WorkerError): engine.exchange(dict(request,owner='other-owner'))
        with self.assertRaises(WorkerError): engine.exchange(dict(request,accounts=[dict(userId='10',handle='invalid handle',at=1)]))
        self.assertIsNone(self.db.execute("SELECT 1 FROM engine_account WHERE user_id='10'").fetchone())

    def test_known_accounts_reuse_cache_and_unknown_accounts_queue_automatically(self):
        engine=self.install();self.evaluate();task=engine.claim()
        self.assertEqual(task['operation'],'Location');self.assertEqual(task['target'],'8')
        engine.complete(dict(target='8',lease=task['lease'],record=dict(userId='8',handle='new_account',status='known',label='Japan',connectedVia='Web',checkedAt=1000)))
        self.evaluate();self.assertEqual(self.db.execute("SELECT outcome FROM engine_account WHERE user_id='8'").fetchone()[0],'allowed')
        self.assertIsNone(self.db.execute("SELECT 1 FROM engine_work WHERE user_id='2'").fetchone())
        self.assertEqual(self.db.execute("SELECT count(*) FROM aux_task WHERE op='Followers' AND target='8'").fetchone()[0],1)

    def test_interrupted_mutation_reconciles_without_another_post(self):
        engine=self.install();self.evaluate()
        # Account 1 was already muted in the imported state. Use an eligible new account.
        self.db.execute("DELETE FROM aux_mute WHERE user_id='1'");self.db.execute("DELETE FROM engine_mute_log WHERE user_id='1'");self.db.execute("UPDATE engine_account SET revision=0 WHERE user_id='1'");self.db.commit();self.evaluate();self.ready()
        task=engine.claim();self.assertEqual(task['operation'],'Mute')
        dispatch=engine.dispatch(dict(target=task['target'],viewer='99',lease=task['lease']))
        self.assertGreater(dispatch['dispatchedAt'],0)
        with self.assertRaises(WorkerError): engine.dispatch(dict(target=task['target'],viewer='99',lease=task['lease']))
        with patch.object(self.control,'command',return_value={}): engine.command(dict(owner=engine.config()['owner'],viewer='99',action='resume'))
        self.ready();reconcile=engine.claim();self.assertEqual(reconcile['operation'],'Reconcile')
        result=dict(target=reconcile['target'],lease=reconcile['lease'],mute=dict(muted=True))
        engine.complete(result);self.assertTrue(engine.complete(result)['duplicate'])
        log=json.loads(self.db.execute("SELECT body FROM engine_mute_log WHERE user_id='1'").fetchone()[0]);self.assertEqual(log['time'],dispatch['dispatchedAt']);self.assertEqual(log['source'],'tool')
        self.assertEqual(self.db.execute("SELECT count(*) FROM aux_mute WHERE user_id='1'").fetchone()[0],1)

    def test_rule_changes_cancel_dispatch_and_reuse_location(self):
        engine=self.install();self.evaluate();self.db.execute("DELETE FROM aux_mute WHERE user_id='1'");self.db.execute("UPDATE engine_account SET revision=0 WHERE user_id='1'");self.db.commit();self.evaluate();self.ready()
        task=engine.claim();engine.policy(dict(revision=1,policy=dict(enabled=True,rules=[])))
        with self.assertRaises(WorkerError): engine.dispatch(dict(target=task['target'],viewer='99',lease=task['lease']))
        self.assertEqual(self.db.execute("SELECT checked_at FROM aux_cache WHERE user_id='1'").fetchone()[0],1)
        with self.assertRaises(WorkerError): engine.policy(dict(revision=1,policy=dict(enabled=True,rules=[])))

    def test_session_mismatch_stops_requests_and_preserves_work(self):
        engine=self.install();self.evaluate();task=engine.claim();engine.complete(dict(target=task['target'],lease=task['lease'],failure='session-viewer-mismatch'))
        self.assertEqual(self.db.execute("SELECT state FROM engine_work WHERE user_id='8'").fetchone()[0],'pending')
        self.assertEqual(engine.status()['operations']['Location']['pauseReason'],'session-viewer-mismatch')

    def test_dashboard_uses_live_records_and_keeps_original_mute_date(self):
        engine=self.install();self.evaluate();snapshot=engine.snapshot()
        self.assertEqual(snapshot['source'],'pi');self.assertEqual(snapshot['dashboard']['total'],1)
        self.assertEqual(snapshot['dashboard']['details']['events'][0]['at'],1)
        self.assertEqual(snapshot['dashboard']['cacheTotal'],2)
        self.assertEqual(snapshot['dashboard']['details']['heat']['based']['total'],2)
        self.assertNotIn('private-not-read',json.dumps(snapshot))

    def test_saved_location_batches_are_adopted_without_rewriting(self):
        engine=self.install();directory=self.worker.root/'existing';directory.mkdir();batch=dict(kind='xflushx-location-work',viewer='99',jobs=[dict(userId='10',handle='pending_batch'),dict(userId='11',handle='reviewed')]);raw=json.dumps(batch);(directory/'batch.json').write_text(raw);(directory/'progress.json').write_text(json.dumps(dict(nextAt=100,intervalMs=6000)));journal=json.dumps(dict(type='review',userId='11',reason='identity-rejected'))+'\n';(directory/'journal.jsonl').write_text(journal)
        engine.adopt_batches();engine.adopt_batches()
        self.assertEqual((directory/'batch.json').read_text(),raw);self.assertEqual((directory/'journal.jsonl').read_text(),journal)
        self.assertEqual(self.db.execute("SELECT state FROM engine_work WHERE user_id='11'").fetchone()[0],'review')
        self.assertEqual(self.db.execute("SELECT count(*) FROM engine_account WHERE user_id='10'").fetchone()[0],1)

    def test_release_refuses_uncertain_mutations(self):
        engine=self.install();self.db.execute("INSERT INTO engine_work(user_id,op,state,dispatched) VALUES('8','Reconcile','pending',100)");self.db.commit()
        with patch.object(self.control,'command',return_value={}):
            with self.assertRaises(WorkerError): engine.command(dict(owner=engine.config()['owner'],viewer='99',action='release'))
        self.assertFalse(engine.config()['active']);self.assertEqual(self.db.execute('SELECT count(*) FROM aux_cache').fetchone()[0],2)

    def test_explicit_unmute_preserves_exception_and_removes_current_mute(self):
        engine=self.install();self.evaluate();engine.actions(dict(action='allow-unmute',userId='1'));self.ready()
        task=engine.claim();self.assertEqual(task['operation'],'Unmute')
        engine.dispatch(dict(target='1',viewer='99',lease=task['lease']))
        engine.complete(dict(target='1',lease=task['lease'],mute=dict(muted=False)))
        self.assertIsNone(self.db.execute("SELECT 1 FROM aux_mute WHERE user_id='1'").fetchone())
        self.assertIsNotNone(self.db.execute("SELECT 1 FROM aux_allow WHERE user_id='1'").fetchone())
        self.assertEqual(engine.snapshot()['dashboard']['total'],0)
        self.assertEqual(json.loads(self.db.execute("SELECT body FROM engine_mute_log WHERE user_id='1'").fetchone()[0])['time'],1)
        engine.actions(dict(action='remove-allow',userId='1'));self.assertIsNone(self.db.execute("SELECT 1 FROM aux_allow WHERE user_id='1'").fetchone())

    def test_release_and_retry_are_idempotent_after_a_lost_acknowledgement(self):
        engine=self.install();owner=engine.config()['owner']
        with patch.object(self.control,'command',return_value={}):
            engine.command(dict(owner=owner,viewer='99',action='release'));engine.command(dict(owner=owner,viewer='99',action='release'))
        self.assertEqual(engine.config()['owner'],'released-'+owner)
        self.assertTrue(engine.exchange(dict(owner=owner,viewer='99',cursor=0,accounts=[]))['updates'])
        engine.acquire(dict(owner='next-browser-00000001',viewer='99'));self.assertEqual(engine.config()['owner'],'next-browser-00000001')

    def test_restoration_only_targets_confirmed_tool_mutes_outside_current_rules(self):
        engine=self.install();self.evaluate();self.assertEqual(engine.actions(dict(action='restore-preview'))['count'],0)
        engine.policy(dict(revision=1,policy=dict(enabled=True,rules=[])));self.evaluate()
        self.assertEqual(engine.actions(dict(action='restore-preview'))['count'],1)
        result=engine.actions(dict(action='restore-start',revision=2));self.assertEqual(result['queued'],1)
        self.assertEqual(self.db.execute("SELECT op FROM engine_work WHERE user_id='1'").fetchone()[0],'Unmute')

    def test_handoff_pages_preserve_completed_and_pending_discovery_without_network(self):
        engine=self.install();owner=engine.config()['owner'];self.db.execute('UPDATE engine_config SET active=0');self.db.commit()
        result=engine.handoff(dict(owner=owner,viewer='99',phase='tasks',after=0))
        self.assertEqual({row['operation'] for row in result['rows']},{'UserTweets','Followers'})
        self.assertEqual(result['rows'][0]['state'],'pending');self.assertEqual(engine.handoff(dict(owner=owner,viewer='99',phase='tasks',after=result['after']))['rows'],[])

    def test_returning_to_pi_merges_newer_chrome_cache_without_repeating_known_lookups(self):
        engine=self.install();self.evaluate();self.db.execute('UPDATE engine_config SET active=0');self.db.execute("UPDATE engine_config SET owner='released-'||owner");self.db.commit()
        engine.acquire(dict(owner='new-browser-owner-000001',viewer='99'))
        value=dict(self.pack,token='new-browser-owner-000001',policy=dict(enabled=True,rules=[]),cache=[*self.pack['cache'],dict(userId='8',handle='new_account',status='known',label='Japan',connectedVia='Web',checkedAt=9999)],pending=[])
        self.control.setup(value)
        self.assertEqual(engine.config()['revision'],2);self.assertEqual(self.db.execute("SELECT checked_at FROM aux_cache WHERE user_id='8'").fetchone()[0],9999)
        self.assertIsNone(self.db.execute("SELECT 1 FROM engine_work WHERE user_id='8' AND op='Location' AND state='pending'").fetchone())
        self.assertTrue(self.db.execute("SELECT 1 FROM aux_task WHERE token='new-browser-owner-000001' AND target='3'").fetchone())

    def test_transient_network_failure_retries_later_without_discarding_an_account(self):
        engine=self.install();self.evaluate();task=engine.claim();engine.complete(dict(target=task['target'],lease=task['lease'],failure='network-or-timeout'))
        self.assertEqual(self.db.execute("SELECT state FROM engine_work WHERE user_id='8'").fetchone()[0],'pending')
        self.assertGreater(engine.status()['operations']['Location']['nextAt'],int(time.time()*1000)+50000)

    def test_cached_reply_detection_is_recorded_once_and_refresh_cannot_erase_it(self):
        engine=self.install();token=self.control.config()[0]['token']
        self.db.execute('INSERT INTO aux_author VALUES(?,?,?,?,?,?,?,?,?)',(token,'2','cached','20','10','1',1000,1,0));self.db.commit()
        engine.enroll_authors();engine.enroll_authors()
        self.assertEqual(self.db.execute("SELECT first_seen,last_seen FROM engine_account WHERE user_id='2'").fetchone(),(100,1000))
        self.assertEqual(self.db.execute("SELECT count(*) FROM engine_discovery_receipt WHERE user_id='2'").fetchone()[0],1)
        self.db.execute('UPDATE engine_config SET active=0');self.db.commit()
        self.control.setup(dict(self.pack,policy=dict(enabled=True,rules=[]),encounters=[dict(userId='2',firstSeen=100,lastSeenAt=100)]))
        self.assertEqual(self.db.execute("SELECT last_seen FROM engine_account WHERE user_id='2'").fetchone()[0],1000)

    def test_large_evaluation_backlog_does_not_starve_locations_or_mutes(self):
        engine=self.install()
        for number in range(1000,1400):
            user_id=str(number)
            engine.enroll(user_id,'account_'+user_id)
            self.control._cache(dict(userId=user_id,handle='account_'+user_id,status='known',label='India',connectedVia='Web',checkedAt=1),'pi')
        self.db.execute("DELETE FROM aux_mute WHERE user_id='1'");self.db.commit()
        # First evaluation creates mute work while materializing unknown accounts.
        self.evaluate()
        self.assertEqual(self.db.execute("SELECT state FROM engine_work WHERE user_id='8'").fetchone()[0],'pending')
        first=engine.claim();self.assertEqual(first['operation'],'Mute')
        self.ready()
        # A local evaluation turn is bounded; it cannot drain the entire cache first.
        local=engine.claim();self.assertEqual(local['operation'],'Evaluate')
        self.ready()
        second=engine.claim();self.assertEqual(second['operation'],'Location')
        self.assertEqual(second['target'],'8')
        self.assertGreater(self.db.execute('SELECT count(*) FROM engine_account WHERE revision=0').fetchone()[0],100)
        self.assertEqual(self.db.execute("SELECT state FROM engine_work WHERE user_id=?",(first['target'],)).fetchone()[0],'running')

    def test_summary_includes_unknown_accounts_before_first_claim(self):
        engine=self.install()
        self.assertEqual(engine.status()['work']['Location']['pending'],1)

    def test_engine_diagnostic_contains_scheduler_state_without_connection_secrets(self):
        engine=self.install();diagnostic=engine.diagnostic()
        self.assertEqual(diagnostic['engine'],'pi-engine')
        self.assertGreater(diagnostic['pendingRuleEvaluations'],0)
        self.assertEqual(diagnostic['work']['Location']['pending'],1)
        self.assertNotIn(engine.config()['owner'],json.dumps(diagnostic))
        self.assertNotIn('policy',diagnostic)

    def test_lost_claim_response_replays_same_lease_without_orphaning_another_account(self):
        engine=self.install();self.evaluate();self.ready()
        request_id='12345678-1234-1234-1234-123456789abc'
        def claim(): return dict(task=engine.claim())
        first=self.control.claim_response(request_id,claim)
        self.assertEqual(first['task']['operation'],'Location')
        # Simulate the HTTP response being lost after the durable claim committed.
        self.ready()
        engine.enroll('88','another_unknown');self.db.commit()
        replay=self.control.claim_response(request_id,lambda:self.fail('Retry must not claim new work'))
        self.assertEqual(first,replay)
        self.assertEqual(self.db.execute("SELECT count(*) FROM engine_work WHERE state='running'").fetchone()[0],1)
        engine.complete(dict(target='8',lease=replay['task']['lease'],record=dict(userId='8',handle='new_account',status='known',label='Japan',connectedVia='Web',checkedAt=1000)))
        self.assertEqual(self.db.execute("SELECT state FROM engine_work WHERE user_id='8'").fetchone()[0],'done')
        self.assertEqual(self.control.claim_response(request_id,lambda:self.fail('Duplicate request changed lease')),first)

    def test_claim_receipts_bounded_and_empty_polls_can_retry(self):
        self.install();request_id='00000000-0000-0000-0000-000000000000'
        self.assertIsNone(self.control.claim_response(request_id,lambda:dict(task=None))['task'])
        self.assertEqual(self.control.claim_response(request_id,lambda:dict(task=dict(operation='Evaluate',rows=[])))['task']['operation'],'Evaluate')
        for number in range(70):
            self.control.claim_response('00000000-0000-0000-0000-'+format(number+1,'012x'),lambda:dict(task=dict(operation='Evaluate',rows=[])))
        self.assertEqual(self.db.execute('SELECT count(*) FROM aux_claim_receipt').fetchone()[0],64)
        with self.assertRaises(WorkerError): self.control.claim_response('bad-request-id',lambda:None)

    def test_timing_capture_only_writes_diagnostic_files(self):
        engine=self.install();before=self.db.total_changes
        with patch.object(self.control,'_running',return_value=True):
            result=self.control.timing_capture(dict(action='start',seconds=30))
        self.assertEqual(result['state'],'requested');self.assertEqual(self.db.total_changes,before)
        self.assertEqual(self.control.timing_capture()['state'],'requested')
        request=json.loads((self.control.directory/'timing-request.json').read_text())
        report=dict(schema=1,kind='xflushx-detailed-timing',captureId=request['id'],state='complete',events=[])
        (self.control.directory/'timing-report.json').write_text(json.dumps(report))
        observed=self.control.timing_capture()
        self.assertEqual({key:observed[key] for key in report},report)
        self.assertIn('quotaScheduling',observed)
        with patch.object(self.control,'_running',return_value=False):
            with self.assertRaises(WorkerError): self.control.timing_capture(dict(action='start',seconds=30))
        with self.assertRaises(WorkerError): self.control.timing_capture(dict(action='start',seconds=10000))

    def test_claim_stage_timings_preserve_selected_task(self):
        engine=self.install();self.evaluate();self.ready();task=engine.claim()
        self.assertEqual(task['operation'],'Location')
        self.assertTrue({'enrollMs','scheduleMs','ruleSelectMs','prioritySelectMs','leaseMs'}<=set(self.control.claim_steps))
        self.assertTrue(all(isinstance(value,(int,float)) and value>=0 for value in self.control.claim_steps.values()))

    def test_claim_and_replay_receipt_rollback_together_on_failed_commit(self):
        import sqlite3
        engine=self.install();self.evaluate();self.ready()
        before=self.db.execute("SELECT state,lease FROM engine_work WHERE user_id='8'").fetchone()
        self.db.execute("CREATE TEMP TRIGGER fail_claim_receipt BEFORE INSERT ON aux_claim_receipt BEGIN SELECT RAISE(ABORT,'synthetic receipt failure'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.control.claim_response('12345678-1234-1234-1234-123456789abc',lambda:dict(task=engine.claim(commit=False)))
        self.assertEqual(self.db.execute("SELECT state,lease FROM engine_work WHERE user_id='8'").fetchone(),before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM engine_work WHERE state='running'").fetchone()[0],0)
        self.db.execute('DROP TRIGGER fail_claim_receipt');self.db.commit()
        statements=[];self.db.set_trace_callback(statements.append)
        result=self.control.claim_response('12345678-1234-1234-1234-123456789abc',lambda:dict(task=engine.claim(commit=False)))
        self.db.set_trace_callback(None)
        self.assertEqual(result['task']['operation'],'Location')
        self.assertEqual(statements.count('COMMIT'),1)

    def test_incremental_schedule_survives_restart_and_exception_removal(self):
        from processing_control import initialize_engine
        engine=self.install();self.evaluate()
        engine.enroll('88','unknown_later');self.db.execute("INSERT INTO aux_allow VALUES('88')");self.db.commit()
        engine.claim();self.assertIsNone(self.db.execute("SELECT 1 FROM engine_work WHERE user_id='88'").fetchone())
        self.db.execute("DELETE FROM aux_allow WHERE user_id='88'");self.db.commit()
        initialize_engine(self.db)
        self.assertIsNotNone(self.db.execute("SELECT 1 FROM engine_schedule_dirty WHERE user_id='88'").fetchone())
        self.ready();engine.claim()
        self.assertIsNotNone(self.db.execute("SELECT 1 FROM engine_work WHERE user_id='88'").fetchone())
        self.assertEqual(self.db.execute("SELECT count(*) FROM aux_cache WHERE user_id IN ('1','2')").fetchone()[0],2)

    def test_incremental_migration_preserves_cache_and_review_records(self):
        from processing_control import initialize_engine
        engine=self.install();self.evaluate()
        self.db.execute("UPDATE engine_work SET state='review',reason='identity-rejected' WHERE user_id='8'")
        engine.enroll('88','migrate_user');self.db.execute('DELETE FROM engine_schedule_dirty')
        self.db.execute("DELETE FROM aux_cursor WHERE name='incremental-scheduling-v1'");self.db.commit()
        cache=self.db.execute('SELECT * FROM aux_cache ORDER BY user_id').fetchall()
        work=self.db.execute('SELECT * FROM engine_work ORDER BY user_id').fetchall()
        initialize_engine(self.db)
        self.assertEqual(self.db.execute('SELECT * FROM aux_cache ORDER BY user_id').fetchall(),cache)
        self.assertEqual(self.db.execute('SELECT * FROM engine_work ORDER BY user_id').fetchall(),work)
        self.assertEqual(self.db.execute('SELECT user_id FROM engine_schedule_dirty').fetchall(),[('88',)])

    def test_paired_status_polls_share_counts_but_keep_controls_and_quotas_fresh(self):
        self.install();self.control._status_cache=None
        with patch.object(self.control,'_status_uncached',wraps=self.control._status_uncached) as counts:
            self.control.status();self.control.status();self.assertEqual(counts.call_count,1)
            self.db.execute("UPDATE aux_op SET paused='rate-limited' WHERE op='Followers'");self.db.commit()
            self.assertEqual(self.control.status()['operations']['Followers']['pauseReason'],'rate-limited')
            self.assertEqual(counts.call_count,1)
            self.db.execute("UPDATE aux_config SET state='paused'");self.db.commit()
            self.assertEqual(self.control.status()['state'],'paused')

    def test_idle_claims_do_not_write_or_commit(self):
        engine=self.install();self.evaluate()
        future=int(time.time()*1000)+60000
        self.db.execute('UPDATE engine_config SET next_at=?',(future,));self.db.execute('UPDATE aux_config SET next_slot=?',(future,));self.db.commit()
        statements=[];self.db.set_trace_callback(statements.append);before=self.db.total_changes
        for number in range(10):
            result=self.control.claim_response('00000000-0000-0000-0000-'+format(number,'012x'),lambda:dict(task=engine.claim(commit=False)))
            self.assertIsNone(result['task'])
        self.db.set_trace_callback(None)
        self.assertEqual(self.db.total_changes,before)
        self.assertFalse(any(sql.startswith(('INSERT','UPDATE','DELETE','BEGIN','COMMIT')) for sql in statements),statements)
        self.assertGreaterEqual(self.control.claim_steps['commitMs'],0.0)

    def test_evaluation_dirty_queue_survives_restart_and_policy_changes(self):
        from processing_control import initialize_engine
        engine=self.install();self.evaluate()
        self.assertEqual(self.db.execute('SELECT count(*) FROM engine_evaluate_dirty').fetchone()[0],0)
        self.control._cache(dict(userId='2',handle='cached',status='known',label='India',connectedVia='Web',checkedAt=20),'pi');self.db.commit()
        initialize_engine(self.db)
        self.assertEqual(self.db.execute('SELECT user_id FROM engine_evaluate_dirty').fetchall(),[('2',)])
        self.evaluate();self.assertEqual(self.db.execute("SELECT outcome FROM engine_account WHERE user_id='2'").fetchone()[0],'waiting-mute')
        engine.policy(dict(revision=1,policy=dict(enabled=True,rules=[])))
        self.assertEqual(self.db.execute('SELECT count(*) FROM engine_evaluate_dirty').fetchone()[0],2)
        self.evaluate();self.assertEqual(self.db.execute("SELECT outcome FROM engine_account WHERE user_id='2'").fetchone()[0],'allowed')
        self.assertEqual(self.db.execute('SELECT count(*) FROM engine_evaluate_dirty').fetchone()[0],0)

    def test_stale_evaluation_does_not_clear_newer_facts_with_same_timestamp(self):
        engine=self.install();task=engine.claim()
        row=next(row for row in task['rows'] if row['userId']=='2')
        self.control._cache(dict(userId='2',handle='cached',status='known',label='India',connectedVia='Web',checkedAt=row['checkedAt']),'pi');self.db.commit()
        engine.complete(dict(operation='Evaluate',revision=task['revision'],results=[dict(userId='2',checkedAt=row['checkedAt'],evaluationVersion=row['evaluationVersion'],match=False,metadata={})]))
        self.assertIsNotNone(self.db.execute("SELECT 1 FROM engine_evaluate_dirty WHERE user_id='2'").fetchone())
        self.evaluate();self.assertEqual(self.db.execute("SELECT outcome FROM engine_account WHERE user_id='2'").fetchone()[0],'waiting-mute')

    def test_evaluation_migration_preserves_already_completed_cache(self):
        from processing_control import initialize_engine
        engine=self.install();self.evaluate()
        before=self.db.execute('SELECT * FROM aux_cache ORDER BY user_id').fetchall()
        self.db.execute('DELETE FROM engine_evaluate_dirty');self.db.execute("DELETE FROM aux_cursor WHERE name='incremental-evaluation-v1'");self.db.commit()
        initialize_engine(self.db)
        self.assertEqual(self.db.execute('SELECT count(*) FROM engine_evaluate_dirty').fetchone()[0],0)
        self.assertEqual(self.db.execute('SELECT * FROM aux_cache ORDER BY user_id').fetchall(),before)

    def test_idle_evaluation_probe_does_not_scan_large_completed_cache(self):
        engine=self.install();self.evaluate()
        rows=[(str(number),'fixture_'+str(number)) for number in range(1000,11000)]
        self.db.executemany('INSERT INTO engine_account(user_id,handle,revision,evaluated_at) VALUES(?,?,1,1)',rows)
        self.db.executemany("INSERT INTO aux_cache VALUES(?,?,'known','Japan','Web',1,1,'chrome')",rows)
        self.db.execute('DELETE FROM engine_evaluate_dirty');self.db.execute('DELETE FROM engine_schedule_dirty')
        future=int(time.time()*1000)+60000;self.db.execute('UPDATE engine_config SET next_at=?',(future,));self.db.execute('UPDATE aux_config SET next_slot=?',(future,));self.db.commit()
        instructions=[];self.db.set_progress_handler(lambda:instructions.append(1) or 0,1000)
        try: self.assertIsNone(engine.claim())
        finally: self.db.set_progress_handler(None,0)
        self.assertLess(len(instructions),5,'An empty evaluation queue must not traverse the completed cache')
