import json
import socket
import threading
import time
import unittest
import urllib.request
from server import ServerActivityTiming,CompanionHTTPServer,Handler


class TestServerActivityTiming(unittest.TestCase):
    def start_capture(self):
        observer=ServerActivityTiming();now=int(time.time()*1000)
        observer.start(dict(id='synthetic-capture',requestedAt=now,seconds=30))
        return observer,now

    def test_trace_is_bounded_and_excludes_private_request_details(self):
        observer,now=self.start_capture()
        observer.record('SECRET_ROUTE',now,5,dict(handlerMs=3,authorization='PRIVATE_TOKEN',cookie='PRIVATE_COOKIE'),method='PRIVATE_METHOD',status=200)
        for number in range(1900): observer.record('sync-exchange',now+number/100,2)
        report=observer.snapshot(dict(captureId='synthetic-capture',startedAt=now,elapsedMs=30000))
        self.assertEqual(len(report['events']),1800)
        self.assertGreater(report['droppedEvents'],0);self.assertLessEqual(len(report['slowestEvents']),20)
        self.assertNotIn('PRIVATE',json.dumps(report));self.assertNotIn('SECRET_ROUTE',json.dumps(report))
        self.assertEqual(report['events'][0]['category'],'other')
        self.assertEqual(ServerActivityTiming.category('/api/worker/status?private=SECRET'),'dashboard-status')
        self.assertFalse(observer.snapshot(dict(captureId='different'))['available'])

    def test_capture_is_opt_in_and_window_clips_elapsed_not_nested_phases(self):
        observer=ServerActivityTiming();observer.record('sync-exchange',1000,100)
        self.assertIsNone(observer.capture)
        observer.start(dict(id='synthetic-capture',requestedAt=1000,seconds=30))
        observer.record('dashboard-status',1100,200,dict(handlerMs=180))
        report=observer.snapshot(dict(captureId='synthetic-capture',startedAt=1200,elapsedMs=1000))
        self.assertEqual(report['summary']['dashboard-status']['totalMs'],100)
        self.assertTrue(report['events'][0]['clipped'])

    def test_loopback_trace_separates_header_wait_dashboard_work_and_queued_worker(self):
        class FixtureHandler(Handler):
            def _do_GET(self):
                time.sleep(.08)
                self.reply(200,dict(ok=True))
            def _do_POST(self):
                self.read_json();self.reply(200,dict(ok=True))
        observer,now=self.start_capture()
        server=CompanionHTTPServer(('127.0.0.1',0),FixtureHandler);server.activity_timing=observer
        thread=threading.Thread(target=server.serve_forever,kwargs=dict(poll_interval=.01),daemon=True);thread.start()
        idle=None
        try:
            idle=socket.create_connection(server.server_address,timeout=2)
            deadline=time.monotonic()+2
            while not hasattr(server,'activity_accept') and time.monotonic()<deadline: time.sleep(.005)
            results=[]
            def worker():
                request=urllib.request.Request('http://127.0.0.1:'+str(server.server_address[1])+'/api/processing/claim',data=b'{"private":"PRIVATE_BODY"}',headers={'Content-Type':'application/json','Authorization':'Bearer PRIVATE_TOKEN','X-Xflushx-Timing-Sent-At':str(int(time.time()*1000))})
                results.append(json.load(urllib.request.urlopen(request,timeout=3)))
            client=threading.Thread(target=worker);client.start();time.sleep(.12)
            idle.sendall(b'GET /api/worker/status HTTP/1.0\r\nHost: localhost\r\n\r\n')
            while idle.recv(4096): pass
            idle.close();idle=None;client.join(3)
            self.assertEqual(results,[dict(ok=True)])
            deadline=time.monotonic()+1
            while not any(e['category']=='worker-claim' for e in observer.capture['events']) and time.monotonic()<deadline: time.sleep(.005)
            report=observer.snapshot(dict(captureId='synthetic-capture',startedAt=now,elapsedMs=30000))
            dashboard=next(e for e in report['events'] if e['category']=='dashboard-status')
            worker_event=next(e for e in report['events'] if e['category']=='worker-claim')
            self.assertGreaterEqual(dashboard['requestReadMs'],80)
            self.assertGreaterEqual(dashboard['handlerMs'],70)
            self.assertGreaterEqual(worker_event['sentToAcceptedMs'],80)
            self.assertIn('bodyReadMs',worker_event);self.assertIn('responseWriteMs',worker_event)
            self.assertNotIn('PRIVATE',json.dumps(report))
        finally:
            if idle: idle.close()
            server.shutdown();thread.join(2);server.server_close()
