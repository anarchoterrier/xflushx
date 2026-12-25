import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
import urllib.error
import json
import socket
import shutil
from pathlib import Path
from server import canonical_url, clean_snapshot

class TestCompanion(unittest.TestCase):
    def test_urls(self):
        self.assertEqual(canonical_url('https://twitter.com/Someone/status/123?s=20'), ('https://x.com/i/web/status/123','post'))
        self.assertEqual(canonical_url('https://x.com/Someone'), ('https://x.com/someone','profile'))
        for url in ['https://x.com.evil.test/foo','http://x.com/foo','https://x.com@evil.test/foo','https://x.com/settings','https://x.com/a/status/abc']:
            with self.assertRaises(ValueError): canonical_url(url)

    def test_api(self):
        with tempfile.TemporaryDirectory() as tmp:
            with socket.socket() as test_socket:
                test_socket.bind(('127.0.0.1',0))
                port=test_socket.getsockname()[1]
            token='a'*32
            server=subprocess.Popen([sys.executable,str(Path(__file__).with_name('server.py')),'--db',tmp+'/data.db','--port',str(port),'--worker-state-root',tmp+'/worker-state','--worker-credentials',tmp+'/missing-private.json'],env={**os.environ,'XFLUSHX_TOKEN':token},stdout=subprocess.DEVNULL)
            base='http://127.0.0.1:'+str(port)
            def req(path,body=None,auth=True):
                headers={'Authorization':'Bearer '+token} if auth else {}
                if body is not None: headers['Content-Type']='application/json'
                return json.load(urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(body).encode() if body is not None else None,headers=headers),timeout=2))
            try:
                for _ in range(50):
                    try: req('/api/status');break
                    except OSError: time.sleep(.05)
                self.assertIsNone(req('/api/status')['snapshot'])
                from update_control import VERSION
                page=urllib.request.urlopen(base+'/',timeout=2).read().decode('utf-8')
                self.assertIn('id="companionFooterVersion">'+VERSION+'</span>',page)
                self.assertNotIn('{{COMPANION_VERSION}}',page)
                self.assertEqual(req('/api/update/status')['version'],VERSION)
                for path,body in [('/api/update/status',None),('/api/update/check',{}),('/api/update/github-install',{}),('/api/update/install',{'archive':'not a zip'})]:
                    with self.assertRaises(urllib.error.HTTPError) as denied: req(path,body,auth=False)
                    self.assertEqual(denied.exception.code,401)
                with self.assertRaises(urllib.error.HTTPError) as invalid_update: req('/api/update/install',{'archive':'not a zip'})
                self.assertEqual(invalid_update.exception.code,400)
                self.assertEqual(req('/api/worker/status')['state'],'no-queue')
                self.assertFalse(req('/api/worker/status')['credentialsPresent'])
                self.assertIsNone(req('/api/worker/diagnostic')['lastAccount'])
                self.assertEqual(req('/api/processing/import-status')['state'],'idle')
                pack=dict(schema=1,kind='xflushx-pi-processing',token='synthetic-background-import-0001',viewer='99',cache=[dict(userId='1',handle='fixture',status='known',label='India',connectedVia='Web',checkedAt=1)],profiles=[],followers=[],exceptions=[],seeds=[],tasks=[],relations=[],recipes={})
                accepted=req('/api/processing/setup',pack);self.assertIn(accepted['state'],('running','complete'))
                for _ in range(100):
                    state=req('/api/processing/import-status')
                    if state['state']!='running': break
                    time.sleep(.02)
                self.assertEqual(state['state'],'complete');self.assertEqual(state['result']['cacheTotal'],1)
                for path,body in [('/api/worker/status',None),('/api/worker/command',{'action':'start'}),('/api/worker/queue',{'schema':1})]:
                    with self.assertRaises(urllib.error.HTTPError) as denied: req(path,body,auth=False)
                    self.assertEqual(denied.exception.code,401)
                with self.assertRaises(urllib.error.HTTPError) as invalid: req('/api/worker/queue',{'schema':1,'kind':'wrong'})
                self.assertEqual(invalid.exception.code,400)
                with self.assertRaises(urllib.error.HTTPError) as invalid: req('/api/worker/command',{'action':'start'})
                self.assertEqual(invalid.exception.code,409)
                self.assertEqual(req('/api/worker/reviews')['reviews'],[])
                if os.environ.get('XFLUSHX_TEST_NODE') or shutil.which('node'):
                    queue=dict(schema=1,kind='xflushx-location-work',batchId='synthetic-http-batch-0001',viewer='99',createdAt=1,notBefore=0,intervalMs=5000,jobs=[dict(userId='1',handle='fixture',enqueuedAt=1)])
                    state=req('/api/worker/queue',queue)
                    self.assertEqual(state['state'],'ready')
                    self.assertEqual(state['total'],1)
                    with self.assertRaises(urllib.error.HTTPError) as missing: req('/api/worker/command',{'action':'start'})
                    self.assertEqual(missing.exception.code,503)
                    req('/api/worker/command',{'action':'pause'})
                    self.assertEqual(req('/api/worker/status')['state'],'paused')
                    result=req('/api/worker/results')
                    self.assertEqual(result['batchId'],queue['batchId'])
                    self.assertEqual(result['records'],[])
                    self.assertNotIn('credentials',result)

                with self.assertRaises(urllib.error.HTTPError) as err: req('/api/status',auth=False)
                self.assertEqual(err.exception.code,401)
                self.assertTrue(req('/api/inbox',{'url':'https://x.com/foo/status/12?s=1'})['added'])
                self.assertFalse(req('/api/inbox',{'url':'https://twitter.com/bar/status/12'})['added'])
                item=req('/api/status')['inbox'][0]
                req('/api/review',{'id':item['id']})
                self.assertIsNotNone(req('/api/status')['inbox'][0]['reviewed'])
                req('/api/delete-reviewed',{})
                self.assertEqual(req('/api/status')['inbox'],[])
                d={'schema':1,'version':'1.39.6','capturedAt':int(time.time()*1000),'dashboard':dict(total=1,verified=1,cacheTotal=2,pending=0,exceptions=0,countries=[],regions=[]),
                   'rules':dict(enabled=True,matchConnectedVia=True,missingLocationAction='allow',labels=['Example']),
                   'share':dict(total=1,allTimeTotal=1,locations=[],allTimeLocations=[],investigated=dict(total=1,muted=1,notMuted=0,pending=0,failed=0,resolved=1)), 'cookie':'secret'}
                req('/api/snapshot',d)
                received=req('/api/status')['snapshot']
                self.assertNotIn('cookie',received)
                self.assertEqual(received['share']['investigated']['mutedPercent'],100)
                with self.assertRaises(urllib.error.HTTPError): req('/api/snapshot',{'schema':2})
                self.assertEqual(req('/api/status')['snapshot'],received)
            finally:
                server.terminate();server.wait(timeout=5)

if __name__=='__main__': unittest.main()
