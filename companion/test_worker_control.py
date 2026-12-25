import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from worker_control import WorkerControl, WorkerError, clean_queue, atomic_json

NODE = os.environ.get('XFLUSHX_TEST_NODE') or shutil.which('node')
FAKE = r'''const fs=require('fs'),path=require('path');const args=process.argv.slice(2),mode=args[0],value=key=>args[args.indexOf(key)+1],dir=value('--state');
if(mode==='--init'){const batch=JSON.parse(fs.readFileSync(value('--queue')));fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'batch.json'),JSON.stringify(batch));fs.writeFileSync(path.join(dir,'progress.json'),JSON.stringify({batchId:batch.batchId,total:batch.jobs.length,completed:0,review:0,requests:0,intervalMs:5000,nextAt:0,pauseReason:''}));console.log(JSON.stringify({initialized:true}));}
else if(mode==='--run'){const lock=path.join(dir,'worker.lock');fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx'});const stop=path.join(dir,'stop-request.json');if(fs.existsSync(stop))fs.unlinkSync(stop);const timer=setInterval(()=>{if(fs.existsSync(stop)){clearInterval(timer);fs.unlinkSync(lock);process.exit(0);}},20);}
else if(mode==='--export-results'){const batch=JSON.parse(fs.readFileSync(path.join(dir,'batch.json')));fs.writeFileSync(value('--out'),JSON.stringify({schema:1,kind:'xflushx-location-results',batchId:batch.batchId,viewer:batch.viewer,records:[],reviews:[],completedAt:0}));console.log(JSON.stringify({exported:0}));}
else process.exit(1);'''

@unittest.skipUnless(NODE, 'Node required for synthetic process fixture')
class TestWorkerControl(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.code = self.base/'code'
        (self.code/'companion').mkdir(parents=True)
        (self.code/'companion/location-queue-worker.cjs').write_text(FAKE,encoding='utf-8')
        (self.code/'companion/location-request-template.browser-headers.example.json').write_text('{}')
        self.credentials = self.base/'private.json'
        self.credentials.write_text('DO_NOT_DISCLOSE_SYNTHETIC_CREDENTIAL')
        self.worker = WorkerControl(self.base/'state',self.code,self.credentials,NODE)
        self.queue = dict(schema=1,kind='xflushx-location-work',batchId='synthetic-batch-00001',viewer='99',createdAt=1,notBefore=0,intervalMs=5000,jobs=[dict(userId='1',handle='Fixture',enqueuedAt=1)])

    def tearDown(self):
        for child in list(self.worker.processes.values()):
            if child.poll() is None:
                # Test fixture only; production controls never signal arbitrary PIDs.
                child.terminate()
            child.wait(timeout=5)
        self.temp.cleanup()

    def wait_stopped(self):
        for _ in range(100):
            if not self.worker.status()['running']: return
            time.sleep(.025)
        self.fail('synthetic worker did not stop')

    def test_controls_preserve_and_resume(self):
        self.assertEqual(self.worker.status()['state'],'no-queue')
        ready=self.worker.upload(self.queue)
        self.assertEqual(ready['total'],1)
        self.assertEqual(ready['state'],'ready')
        self.worker.command('start')
        time.sleep(.1)
        running=self.worker.status()
        self.assertTrue(running['running'])
        pid=self.worker.processes[running['batch']].pid
        self.worker.command('start')
        self.assertEqual(self.worker.processes[running['batch']].pid,pid)
        with self.assertRaises(WorkerError): self.worker.download()
        self.worker.command('pause')
        self.wait_stopped()
        self.assertEqual(self.worker.status()['state'],'paused')
        output=self.worker.download()
        self.assertEqual(json.loads(output.read_text())['batchId'],self.queue['batchId'])
        self.assertNotIn('DO_NOT_DISCLOSE',json.dumps(self.worker.status()))
        self.worker.command('resume')
        time.sleep(.1)
        self.assertTrue(self.worker.status()['running'])
        self.worker.command('stop')
        self.wait_stopped()
        self.assertEqual(self.worker.status()['state'],'stopped')
        saved=json.loads((self.worker._dir(running['batch'])/'batch.json').read_text())
        self.assertEqual(saved['jobs'][0]['userId'],'1')

    def test_adopts_cli_and_quota_state(self):
        directory=self.worker.root/'batch-1'
        directory.mkdir()
        atomic_json(directory/'batch.json',self.queue)
        now=int(time.time()*1000)
        atomic_json(directory/'progress.json',dict(batchId=self.queue['batchId'],total=35430,completed=18,review=0,requests=18,intervalMs=5000,nextAt=now+5000,quotas=[dict(limit=50,remaining=32,reset=now+60000)],lastCompletedAt=now,pauseReason=''))
        atomic_json(directory/'worker.lock',dict(pid=os.getpid()))
        status=self.worker.status()
        self.assertEqual(status['batch'],'batch-1')
        self.assertEqual(status['completed'],18)
        self.assertEqual(status['pending'],35412)
        self.assertEqual(status['state'],'running','normal pacing is not a quota cooldown')
        self.worker.upload(self.queue)
        self.assertEqual(len(self.worker._names()),1,'same batch imports adopt original CLI state')
        before=(directory/'progress.json').read_bytes()
        self.worker.command('pause')
        self.assertTrue((directory/'stop-request.json').exists())
        self.assertEqual((directory/'progress.json').read_bytes(),before)
        (directory/'stop-request.json').unlink()
        atomic_json(directory/'progress.json',dict(total=10,completed=2,review=0,requests=2,intervalMs=5000,nextAt=now+60000,quotas=[dict(limit=50,remaining=0,reset=now+60000)]))
        self.assertEqual(self.worker.status()['state'],'cooldown')
        (directory/'worker.lock').unlink()

    def test_boundaries_and_review_projection(self):
        self.worker.upload(self.queue)
        for value in (None,{},dict(self.queue,batchId='../secret'),dict(self.queue,jobs=[dict(userId='1',handle='$(touch bad)',enqueuedAt=1)])):
            with self.assertRaises(WorkerError): clean_queue(value)
        with self.assertRaises(WorkerError): self.worker.select('../secret')
        with self.assertRaises(WorkerError): self.worker.command('arbitrary-shell-command')
        source=self.worker._dir(self.worker.status()['batch'])
        (source/'journal.jsonl').write_text(json.dumps(dict(type='review',userId='1',reason='identity-rejected',secret='not-for-browser'))+'\n')
        reviews=self.worker.reviews()
        self.assertEqual(reviews,[dict(userId='1',handle='fixture',reason='identity-rejected')])
        self.assertNotIn('not-for-browser',json.dumps(reviews))
        (source/'journal.jsonl').write_text(json.dumps(dict(type='review',userId='1',reason='identity-rejected',detail='user-result-missing',secret='not-for-browser'))+'\n')
        self.assertEqual(self.worker.reviews()[0]['detail'],'user-result-missing')
        self.assertNotIn(str(self.credentials),json.dumps(self.worker.status()))
        atomic_json(source/'web-control.json',{'intent':'running'})
        (source/'worker.log').write_text(json.dumps({'ok':False,'category':'invalid-json','private':'DO_NOT_DISCLOSE_SYNTHETIC_CREDENTIAL'})+'\n')
        interrupted=self.worker.status()
        self.assertEqual(interrupted['state'],'interrupted')
        self.assertEqual(interrupted['pauseReason'],'local-invalid-json')
        self.assertNotIn('DO_NOT_DISCLOSE',json.dumps(interrupted))
        atomic_json(source/'progress.json',dict(total=1,completed=0,review=0,requests=1,intervalMs=5000,pauseReason='unexpected-response',lastIssue={'at':1,'userId':'1','handle':'DO_NOT_DISCLOSE','httpStatus':200,'failureKind':'unexpected-response','responseFormat':'json','parserIssue':'user-result-missing','raw':'DO_NOT_DISCLOSE','responseShape':{'userResultPresent':False,'labelType':'absent','raw':'DO_NOT_DISCLOSE'}}))
        diagnostic=self.worker.diagnostic()
        self.assertEqual(diagnostic['lastAccount'],dict(userId='1',handle='fixture'))
        self.assertTrue(diagnostic['responseDetailsAvailable'])
        self.assertEqual(diagnostic['lastIssue']['httpStatus'],200)
        self.assertNotIn('DO_NOT_DISCLOSE',json.dumps(diagnostic))
        atomic_json(source/'progress.json',dict(total=1,completed=0,review=0,requests=1,intervalMs=5000,pauseReason='unexpected-response'))
        old=self.worker.diagnostic()
        self.assertFalse(old['responseDetailsAvailable'])
        self.assertEqual(old['lastAccount']['userId'],'1','older journals identify the last account without another X request')
        self.assertEqual(clean_queue(dict(self.queue,authorization='not-saved')).get('authorization'),None)
        changed=dict(self.queue,jobs=[dict(userId='2',handle='other',enqueuedAt=1)])
        with self.assertRaises(WorkerError): self.worker.upload(changed)

if __name__=='__main__': unittest.main()
