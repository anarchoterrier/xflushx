import json
import time
import unittest
from unittest.mock import patch
import test_engine
from worker_control import WorkerError


class TestLocationBudget(unittest.TestCase):
    setUp=test_engine.TestExecutionEngine.setUp
    tearDown=test_engine.TestExecutionEngine.tearDown
    install=test_engine.TestExecutionEngine.install
    evaluate=test_engine.TestExecutionEngine.evaluate
    ready=test_engine.TestExecutionEngine.ready
    def budget(self,remaining,reset,now):
        q=dict(limit=50,remaining=remaining,reset=reset,scope='endpoint')
        self.db.execute("UPDATE engine_op SET quota=?,next_at=? WHERE op='Location'",(json.dumps([q]),now+5000 if remaining else reset+5000))
        self.engine.record_location_budget([q],now,now);self.db.commit()
        return q

    def test_deadline_uses_remaining_budget_and_survives_new_engine_object(self):
        from processing_control import PiEngine
        self.install();now=1000000;self.budget(43,now+712000,now)
        plan=PiEngine(self.control).location_schedule(now+5000)
        self.assertEqual(plan['targetIntervalMs'],int(707000/43))
        self.assertFalse(plan['due'])
        self.assertTrue(PiEngine(self.control).location_schedule(plan['nextDue'])['due'])

    def test_due_location_can_run_while_mute_waits_without_releasing_its_lease(self):
        engine=self.install();self.evaluate()
        self.control._cache(dict(userId='2',handle='cached',status='known',label='India',connectedVia='India App Store',checkedAt=20),'pi');self.db.commit();self.evaluate();self.ready()
        task=engine.claim();self.assertEqual(task['operation'],'Mute')
        now=int(time.time()*1000);self.budget(43,now+10000,now-20000);self.ready()
        child=engine.claim(location_only=True);self.assertEqual(child['operation'],'Location')
        self.assertEqual(self.db.execute("SELECT state,lease FROM engine_work WHERE user_id='2'").fetchone(),('running',task['lease']))
        self.assertNotEqual(child['target'],task['target'])

    def test_not_due_and_zero_quota_do_not_claim_extra_location(self):
        engine=self.install();self.evaluate();now=int(time.time()*1000)
        self.budget(43,now+712000,now);before=self.db.total_changes
        self.assertIsNone(engine.claim(location_only=True));self.assertEqual(self.db.total_changes,before)
        self.budget(0,now+60000,now)
        self.assertIsNone(engine.claim(location_only=True))
        self.assertTrue(engine.location_schedule(now+10000)['blocked'])

    def test_app_quota_and_reset_cooldown_are_not_overridden(self):
        engine=self.install();self.evaluate();now=int(time.time()*1000)
        endpoint=self.budget(43,now+60000,now-60000)
        self.db.execute("UPDATE engine_op SET quota=?,next_at=0 WHERE op='Location'",(json.dumps([endpoint,dict(limit=100,remaining=0,reset=now+120000,scope='app24h')]),));self.db.commit()
        self.assertFalse(engine.location_schedule(now)['due'])
        self.budget(0,now+10000,now)
        self.assertFalse(engine.location_schedule(now+12000)['due'])
        self.assertTrue(engine.location_schedule(now+15001)['due'])

    def test_virtual_full_window_uses_50_responses_without_exceeding_limit(self):
        engine=self.install();self.evaluate()
        for number in range(1000,1100): engine.enroll(str(number),'fixture_'+str(number))
        self.db.commit();clock=[1000000];reset=clock[0]+900000
        self.db.execute("UPDATE engine_op SET quota=?,next_at=0 WHERE op='Location'",(json.dumps([dict(limit=50,remaining=50,reset=reset,scope='endpoint')]),));self.ready();count=0;at=[]
        with patch('processing_control.time.time',side_effect=lambda:clock[0]/1000):
            while clock[0]<reset:
                task=engine.claim(location_only=True)
                if task:
                    count+=1;at.append(clock[0])
                    engine.complete(dict(target=task['target'],lease=task['lease'],record=dict(userId=task['target'],handle=task['handle'],status='known',label='Japan',connectedVia='Web',checkedAt=clock[0]),pacing=dict(nextAt=clock[0]+5000 if count<50 else reset+5000,intervalMs=5000,quotas=[dict(limit=50,remaining=50-count,reset=reset,scope='endpoint')])))
                clock[0]+=5000
        self.assertEqual(count,50)
        self.assertTrue(all(b-a>=5000 for a,b in zip(at,at[1:])))
        self.assertLess(at[-1],reset)
        self.assertEqual(self.db.execute("SELECT count(*) FROM aux_cache WHERE user_id IN ('1','2')").fetchone()[0],2)
        self.assertEqual(engine.location_schedule(reset-1)['remaining'],0)

    def test_cache_change_after_claim_cancels_mute_dispatch(self):
        engine=self.install();self.evaluate()
        self.control._cache(dict(userId='2',handle='cached',status='known',label='India',connectedVia='India App Store',checkedAt=20),'pi');self.db.commit();self.evaluate();self.ready()
        task=engine.claim();self.assertEqual(task['operation'],'Mute')
        self.control._cache(dict(userId='2',handle='cached',status='known',label='United States',connectedVia='United States App Store',checkedAt=30),'pi');self.db.commit()
        with self.assertRaises(WorkerError): engine.dispatch(dict(target=task['target'],viewer='99',lease=task['lease']))
        self.assertEqual(self.db.execute("SELECT dispatched FROM engine_work WHERE user_id='2'").fetchone()[0],0)

    def test_daily_exhaustion_holds_shared_queue_and_duplicate_receipt_does_not_count_twice(self):
        engine=self.install();self.evaluate();self.ready();task=engine.claim();self.assertEqual(task['operation'],'Location')
        now=int(time.time()*1000);reset=now+60000
        receipt=dict(target=task['target'],lease=task['lease'],record=dict(userId=task['target'],handle=task['handle'],status='known',label='Japan',connectedVia='Web',checkedAt=now),pacing=dict(nextAt=reset+5000,intervalMs=5000,quotas=[dict(limit=50,remaining=49,reset=reset,scope='endpoint'),dict(limit=100,remaining=0,reset=reset+60000,scope='app24h')]))
        engine.complete(receipt);count=engine.location_schedule()['workerResponses']
        self.assertTrue(engine.complete(receipt)['duplicate'])
        self.assertEqual(engine.location_schedule()['workerResponses'],count)
        self.assertGreaterEqual(engine.config()['nextAt'],reset+65000)
        self.assertGreaterEqual(self.control.config()[4],reset+65000)
        self.assertIsNone(engine.claim(location_only=True))
