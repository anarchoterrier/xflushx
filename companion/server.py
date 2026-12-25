#!/usr/bin/env python3
"""Local-only xflushx companion prototype, standard library + SQLite."""
import argparse
import hmac
import json
import os
import re
import sqlite3
import time
import threading
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from worker_control import WorkerControl, WorkerError, MAX_QUEUE
from dashboard_data import clean_details
from processing_control import ProcessingControl, ProcessingImport, PiEngine
from update_control import UpdateControl, VERSION

ROOT = Path(__file__).resolve().parent
LIMIT = 512 * 1024
SNAPSHOT_LIMIT = 8 * 1024 * 1024
ASSETS = {
    "/update-ui.js": (ROOT / "update-ui.js", "text/javascript; charset=utf-8"),
    "/live-metrics.js": (ROOT / "live-metrics.js", "text/javascript; charset=utf-8"),
    "/feed-sieve.png": (ROOT.parent / "extension/icons/feed-sieve-48.png", "image/png"),
    "/processing-ui.js": (ROOT / "processing-ui.js", "text/javascript; charset=utf-8"),
    "/companion-dashboard.js": (ROOT / "companion-dashboard.js", "text/javascript; charset=utf-8"),
    "/heat-map.js": (ROOT.parent / "extension/heat-map.js", "text/javascript; charset=utf-8"),
    "/regions.js": (ROOT.parent / "extension/regions.js", "text/javascript; charset=utf-8"),
    "/geography.js": (ROOT.parent / "extension/geography.js", "text/javascript; charset=utf-8"),
    "/map-shapes.js": (ROOT.parent / "extension/map-shapes.js", "text/javascript; charset=utf-8"),
    "/options-theme.css": (ROOT.parent / "extension/options.css", "text/css; charset=utf-8"),
    "/": (ROOT / "index.html", "text/html; charset=utf-8"),
    "/app.js": (ROOT / "app.js", "text/javascript; charset=utf-8"),
    "/worker-ui.js": (ROOT / "worker-ui.js", "text/javascript; charset=utf-8"),
    "/style.css": (ROOT / "style.css", "text/css; charset=utf-8"),
    "/activity-share-model.js": (ROOT.parent / "extension/activity-share-model.js", "text/javascript; charset=utf-8"),
    "/activity-share-render.js": (ROOT.parent / "extension/activity-share-render.js", "text/javascript; charset=utf-8"),
}

def canonical_url(value):
    if not isinstance(value, str) or len(value) > 2048:
        raise ValueError("Enter an X profile or post URL.")
    u = urlsplit(value.strip())
    if u.scheme != "https" or u.netloc.lower() not in ("x.com", "www.x.com", "twitter.com", "www.twitter.com"):
        raise ValueError("Only HTTPS X/Twitter URLs are accepted.")
    path = u.path.rstrip("/")
    if re.fullmatch(r"/(?:[A-Za-z0-9_]{1,15}/status|i/web/status)/[0-9]{1,25}", path):
        return "https://x.com/i/web/status/" + path.split("/")[-1], "post"
    if re.fullmatch(r"/[A-Za-z0-9_]{1,15}", path) and path[1:].lower() not in {"home","explore","search","i","settings","messages","notifications","compose","login","logout","intent","share","tos","privacy"}:
        return "https://x.com/" + path[1:].lower(), "profile"
    raise ValueError("Enter a profile or individual post URL.")

def num(n):
    if type(n) is not int or not 0 <= n <= 10**15:
        raise ValueError("Invalid count or timestamp.")
    return n

def label(s):
    if not isinstance(s, str) or not 1 <= len(s) <= 200:
        raise ValueError("Invalid label.")
    return s

def clean_rows(rows):
    if not isinstance(rows, list) or len(rows) > 500:
        raise ValueError("Invalid location totals.")
    return [{"label": label(r["label"]), "count": num(r["count"])} for r in rows]

def clean_snapshot(d):
    if d["schema"] != 1 or type(d["schema"]) is not int:
        raise ValueError("Unsupported snapshot schema.")
    stats, share, rules = d["dashboard"], d["share"], d["rules"]
    if not isinstance(rules["labels"], list) or len(rules["labels"]) > 500:
        raise ValueError("Invalid rules.")
    if type(rules["enabled"]) is not bool or type(rules["matchConnectedVia"]) is not bool or rules["missingLocationAction"] not in ("allow","mute"):
        raise ValueError("Invalid rule settings.")
    if not isinstance(d["version"], str) or not re.fullmatch(r"[0-9.]{1,30}", d["version"]):
        raise ValueError("Invalid extension version.")
    counts = {k: num(stats[k]) for k in ("total","verified","cacheTotal","pending","exceptions")}
    counts["countries"] = clean_rows(stats["countries"])
    counts["regions"] = clean_rows(stats["regions"])
    if stats.get("details") is not None: counts["details"]=clean_details(stats["details"])
    investigation = {k:num(share["investigated"][k]) for k in ("total","muted","notMuted","pending","failed","resolved")}
    for k in ("muted","notMuted"):
        investigation[k+"Percent"] = 100*investigation[k]/investigation["resolved"] if investigation["resolved"] else 0
    return {"schema":1,"version":d["version"],"capturedAt":num(d["capturedAt"]),
            "dashboard":counts,"rules":{"enabled":rules["enabled"],"matchConnectedVia":rules["matchConnectedVia"],
            "missingLocationAction":rules["missingLocationAction"],"labels":[label(s) for s in rules["labels"]]},
            "share":{"total":num(share["total"]),"allTimeTotal":num(share["allTimeTotal"]),
            "investigated":investigation,"locations":clean_rows(share["locations"]),
            "allTimeLocations":clean_rows(share["allTimeLocations"])}}

def initialize(db):
    db.execute("CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, received INTEGER NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY, url TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, submitted INTEGER NOT NULL, reviewed INTEGER)")
    db.commit()

class DashboardReadCache:
    """Independent read-only projections; HTTP/worker writer never waits for charts."""
    def __init__(self,database,processing,observer=None):
        self.database=Path(database).resolve();self.processing=processing;self.observer=observer
        self.lock=threading.Lock();self.stop_event=threading.Event();self.chart_event=threading.Event()
        self.counts=None;self.chart=None;self.chart_pending=False;self.chart_error=False;self.counts_error=False;self.threads=[]
    def start(self):
        for kind in ('status','charts'):
            thread=threading.Thread(target=self._loop,args=(kind,),daemon=True,name='xflushx-dashboard-'+kind);self.threads.append(thread);thread.start()
    def close(self):
        self.stop_event.set();self.chart_event.set()
        for thread in self.threads: thread.join(2)
    def _build(self,kind):
        db=sqlite3.connect(self.database.as_uri()+'?mode=ro',uri=True,timeout=1)
        try:
            db.execute('PRAGMA query_only=ON');db.set_progress_handler(lambda:int(self.stop_event.is_set()),10000);db.execute('BEGIN')
            # No constructor/migrations, writes, credentials or X calls on this connection.
            control=object.__new__(ProcessingControl);control.db=db;control.worker=self.processing.worker
            control.directory=self.processing.directory;control.process=None;control.local_issue=''
            engine=PiEngine(control)
            if not engine.config(): return None
            if kind=='charts': return engine.snapshot()
            return dict(worker=engine.worker_status(),engine=engine.status(),processing=control.status(),countsCheckedAt=int(time.time()*1000))
        finally: db.rollback();db.close()
    def _loop(self,kind):
        while not self.stop_event.is_set():
            if kind=='charts':
                self.chart_event.wait();self.chart_event.clear()
                if self.stop_event.is_set(): break
            start=time.monotonic();wall=time.time()*1000;value=None;failed=False
            try: value=self._build(kind)
            except Exception: failed=True  # Preserve the last projection and retry; never affect the writer.
            if self.observer: self.observer.record('dashboard-calculation' if kind=='charts' else 'status-calculation',wall,(time.monotonic()-start)*1000)
            with self.lock:
                if kind=='charts':
                    if value is not None: self.chart=value
                    self.chart_pending=False;self.chart_error=failed
                else:
                    if value is not None: self.counts=value
                    self.counts_error=failed
            if kind=='status': self.stop_event.wait(3)
    def status(self):
        with self.lock: return self.counts
    def failed(self):
        with self.lock: return self.counts_error
    def snapshot(self,request=False):
        with self.lock:
            value=self.chart
            if request and not self.chart_pending and (value is None or int(time.time()*1000)-value['capturedAt']>=60000):
                self.chart_pending=True;self.chart_error=False;self.chart_event.set()
            return value,self.chart_pending,self.chart_error


def live_processing_status(processing,cached):
    config=processing.config();running=processing._running();value=dict(cached or {})
    value.update(configured=bool(config),running=running,state='pausing' if running and config and config[1]!='running' else 'interrupted' if not running and config and config[1]=='running' else config[1] if config else 'needs-setup',discoveryEnabled=config[2] if config else True,followersEnabled=config[3] if config else True,localIssue=processing.local_issue)
    value['operations']={op:dict(nextAt=at,intervalSeconds=interval/1000,quota=json.loads(quota),pauseReason=paused) for op,at,interval,quota,paused in processing.db.execute('SELECT op,next_at,interval_ms,quota,paused FROM aux_op')}
    value.setdefault('tasks',{});value.setdefault('authors',0);value.setdefault('previouslyCached',0);value.setdefault('excluded',0);value.setdefault('waitingLocations',0);value.setdefault('priorityLocations',0);value.setdefault('cache',{});value.setdefault('cacheTotal',0);value.setdefault('followersCached',0);value['cacheSetupPresent']=bool(config);value['statisticsPending']=cached is None
    value['recipes']={op:bool(config and config[0]['recipes'].get(op)) for op in ('UserTweets','TweetDetail')}
    return value


def fast_worker_status(server):
    engine=PiEngine(server.processing);cfg=engine.config();cache=getattr(server,'dashboard_cache',None)
    if not cfg or cache is None: return dict(engine.worker_status() if cfg else server.worker.status(),engine=engine.status(),processing=server.processing.status(),checkedAt=int(time.time()*1000))
    saved=cache.status() or {};worker=dict(saved.get('worker',{}));state=dict(saved.get('engine',{}));running=server.processing._running()
    at,interval,quota,paused=server.db.execute("SELECT next_at,interval_ms,quota,paused FROM engine_op WHERE op='Location'").fetchone()
    state.update(configured=True,protocol=1,viewer=cfg['viewer'],active=cfg['active'],policy=cfg['policy'],revision=cfg['revision'])
    state['operations']={op:dict(nextAt=deadline,intervalSeconds=spacing/1000,quota=json.loads(q),pauseReason=reason) for op,deadline,spacing,q,reason in server.db.execute('SELECT * FROM engine_op')}
    state.setdefault('work',{});state.setdefault('accounts',0);state.setdefault('muted',0);state['statisticsPending']=not bool(saved)
    worker.update(available=True,credentialsPresent=server.worker.credentials.is_file(),batch='pi-engine',batches=[],running=running,state='interrupted' if cfg['active'] and not running else 'running' if cfg['active'] and not paused else 'paused-error' if paused else 'pausing' if running else 'paused',pauseReason=paused,intervalSeconds=interval/1000,nextAt=max(at,cfg['nextAt']),quota=json.loads(quota),canDownload=False)
    for key in ('total','completed','review','pending','requests'): worker.setdefault(key,0)
    worker.update(engine=state,processing=live_processing_status(server.processing,saved.get('processing')),checkedAt=int(time.time()*1000),countsCheckedAt=saved.get('countsCheckedAt'),statisticsPending=not bool(saved),statisticsError=cache.failed(),locationSchedule=engine.location_schedule())
    return worker


class ServerActivityTiming:
    """Opt-in bounded activity trace; fixed categories only, never request contents."""
    CATEGORIES={'worker-claim','worker-result','worker-dispatch','dashboard-snapshot','dashboard-status','engine-status','processing-status','sync-exchange','sync-setup','sync-command','diagnostic','asset','other','incomplete-request','background-maintenance','dashboard-calculation','status-calculation'}
    PHASES={'requestReadMs','handlerMs','bodyReadMs','jsonParseMs','serializeMs','responseWriteMs','tickMs','updateCheckMs','restartCheckMs','sentToAcceptedMs'}
    def __init__(self): self.capture=None;self.lock=threading.Lock()
    def start(self,request):
        with self.lock: self.capture=dict(id=request['id'],start=request['requestedAt'],end=request['requestedAt']+(request['seconds']+60)*1000,events=[],slow=[],sequence=0,dropped=0)
    def active(self): return bool(self.capture and time.time()*1000<self.capture['end'])
    @staticmethod
    def category(path):
        path=path.split('?',1)[0]
        return {'/api/processing/claim':'worker-claim','/api/processing/claim-location':'worker-claim','/api/processing/complete':'worker-result','/api/engine/dispatch':'worker-dispatch','/api/status':'dashboard-snapshot','/api/worker/status':'dashboard-status','/api/engine/status':'engine-status','/api/processing/status':'processing-status','/api/hybrid/exchange':'sync-exchange','/api/processing/setup':'sync-setup','/api/hybrid/acquire':'sync-command','/api/hybrid/handoff':'sync-command','/api/hybrid/command':'sync-command','/api/processing/timing':'diagnostic','/api/worker/diagnostic':'diagnostic'}.get(path,'asset' if path in ASSETS else 'other' if path else 'incomplete-request')
    def record(self,category,start,duration,phases=None,method=None,status=None):
        with self.lock: self._record(category,start,duration,phases,method,status)
    def _record(self,category,start,duration,phases=None,method=None,status=None):
        try:
            c=self.capture
            if not c or start>=c['end'] or start+duration<=c['start']: return
            if category not in self.CATEGORIES: category='other'
            c['sequence']+=1
            item=dict(sequence=c['sequence'],startAt=round(start,3),durationMs=round(max(0,duration),3),category=category)
            if method in ('GET','POST','OPTIONS'): item['method']=method
            if type(status) is int and 100<=status<=599: item['status']=status
            for key,value in (phases or {}).items():
                if key in self.PHASES and isinstance(value,(int,float)) and 0<=value<=3600000: item[key]=round(value,3)
            if len(c['events'])<1800: c['events'].append(item)
            else: c['dropped']+=1
            c['slow'].append(item);c['slow']=sorted(c['slow'],key=lambda item:item['durationMs'],reverse=True)[:20]
        except Exception: pass  # Diagnostics must not change processing outcomes.
    def snapshot(self,report):
        with self.lock:
            original=self.capture
            c={**original,'events':list(original['events']),'slow':list(original['slow'])} if original else None
        if not c or c['id']!=report.get('captureId'): return dict(available=False,reason='server-capture-not-available')
        begin=report['startedAt'];end=begin+report['elapsedMs'];events=[];summary={}
        for original in c['events']:
            left=max(begin,original['startAt']);right=min(end,original['startAt']+original['durationMs'])
            if right<=left: continue
            item=dict(original);item['startAt']=left;item['durationMs']=round(right-left,3)
            if left!=original['startAt'] or right!=original['startAt']+original['durationMs']: item['clipped']=True
            events.append(item);row=summary.setdefault(item['category'],dict(count=0,totalMs=0,maxMs=0));row['count']+=1;row['totalMs']+=item['durationMs'];row['maxMs']=max(row['maxMs'],item['durationMs'])
        for row in summary.values():
            row['totalMs']=round(row['totalMs'],3);row['maxMs']=round(row['maxMs'],3)
        slow=[item for item in c['slow'] if item['startAt']<end and item['startAt']+item['durationMs']>begin]
        return dict(available=True,scope='Server activity overlapping the worker capture. Server times overlap worker RPC times: do not add them together. Read-only background calculations can overlap requests; their elapsed time is not main-thread blocking time. Request lifecycle includes request-line/header reading, handler work and response writes. Phases are nested. sentToAcceptedMs includes client preparation and local transport as well as waiting before accept; it is not pure queue time. Summary covers retained events; slowestEvents may include dropped events.',startedAt=begin,endedAt=end,events=events,summary=summary,droppedEvents=c['dropped'],slowestEvents=slow)


class CompanionHTTPServer(HTTPServer):
    def get_request(self):
        connection,address=super().get_request()
        self.activity_accept=(time.time()*1000,time.monotonic())
        return connection,address
    def service_actions(self):
        observer=getattr(self,'activity_timing',None)
        start=time.monotonic();wall=time.time()*1000;self.activity_background={}
        try: return self._service_actions()
        finally:
            if observer: observer.record('background-maintenance',wall,(time.monotonic()-start)*1000,self.activity_background)
    def _service_actions(self):
        if getattr(self,'restart_at',0) and time.monotonic() >= self.restart_at:
            self.db.commit()
            os.execv(sys.executable,[sys.executable,*sys.argv])
        if hasattr(self,'imports') and self.imports.running(): return
        update_started=time.monotonic()
        update_ready=hasattr(self,'updates') and self.updates.finish_github()
        self.activity_background['updateCheckMs']=(time.monotonic()-update_started)*1000
        if update_ready:
            self.restart_at=time.monotonic()+1
            return
        if hasattr(self,'processing'):
            try:
                tick_started=time.monotonic();self.processing.tick()
                self.activity_background['tickMs']=(time.monotonic()-tick_started)*1000
                restart_started=time.monotonic()
                engine=PiEngine(self.processing);cfg=engine.config()
                if cfg and cfg['active'] and not self.processing._running() and self.processing.config()[1]=='running' and time.monotonic()>=getattr(self,'engine_restart_at',0):
                    self.engine_restart_at=time.monotonic()+60
                    engine.command(dict(owner=cfg['owner'],viewer=cfg['viewer'],action='resume'))
                self.activity_background['restartCheckMs']=(time.monotonic()-restart_started)*1000
            except (OSError,ValueError,TypeError,WorkerError,sqlite3.Error): self.processing.local_issue='Local cache synchronization needs attention; saved queues are preserved.'

class Handler(BaseHTTPRequestHandler):
    def handle(self):
        accepted=getattr(self.server,'activity_accept',(time.time()*1000,time.monotonic()))
        self.activity_start=accepted;self.activity_phases={};self.activity_status=None
        try: return super().handle()
        finally:
            observer=getattr(self.server,'activity_timing',None)
            if observer:
                self.activity_phases.setdefault('requestReadMs',(time.monotonic()-accepted[1])*1000)
                observer.record(observer.category(getattr(self,'path','')),accepted[0],(time.monotonic()-accepted[1])*1000,self.activity_phases,getattr(self,'command',None),self.activity_status)
    def _timed_handler(self,fn):
        started=time.monotonic();self.activity_phases['requestReadMs']=(started-self.activity_start[1])*1000
        sent=self.headers.get('X-Xflushx-Timing-Sent-At','')
        if getattr(self,'path','') in ('/api/processing/claim','/api/processing/claim-location','/api/processing/complete','/api/engine/dispatch') and re.fullmatch(r'[0-9]{13}',sent):
            delay=self.activity_start[0]-int(sent)
            if 0<=delay<=120000: self.activity_phases['sentToAcceptedMs']=delay
        try: return fn()
        finally: self.activity_phases['handlerMs']=(time.monotonic()-started)*1000
    def send_response(self,code,message=None):
        self.activity_status=code
        return super().send_response(code,message)
    def do_GET(self): return self._timed_handler(self._do_GET)
    def do_POST(self): return self._timed_handler(self._do_POST)
    def do_OPTIONS(self): return self._timed_handler(self._do_OPTIONS)
    def _do_OPTIONS(self):
        # Some Chromium variants preflight authenticated extension-origin LAN requests.
        origin=self.headers.get('Origin','')
        if not re.fullmatch(r'chrome-extension://[a-p]{32}',origin) or not self.path.startswith('/api/'):
            self.reply(403,{'error':'Origin not allowed.'});return
        self.send_response(204);self.send_header('Access-Control-Allow-Origin',origin)
        self.send_header('Access-Control-Allow-Methods','GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers','Authorization, Content-Type')
        self.send_header('Vary','Origin');self.send_header('Content-Length','0');self.end_headers()
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def log_message(self, *_):
        pass
    def send_data(self, status, content, mime="application/json; charset=utf-8"):
        write_started=time.monotonic();self.activity_status=status
        self.send_response(status)
        origin=self.headers.get('Origin','')
        if re.fullmatch(r'chrome-extension://[a-p]{32}',origin):
            self.send_header('Access-Control-Allow-Origin',origin);self.send_header('Vary','Origin')
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(content)
        self.activity_phases['responseWriteMs']=self.activity_phases.get('responseWriteMs',0)+(time.monotonic()-write_started)*1000
    def reply(self, status, value):
        serialize_started=time.monotonic();content=json.dumps(value,ensure_ascii=False).encode()
        self.activity_phases['serializeMs']=self.activity_phases.get('serializeMs',0)+(time.monotonic()-serialize_started)*1000
        self.send_data(status,content)
    def authorized(self):
        supplied=self.headers.get("Authorization","").encode()
        if not hmac.compare_digest(supplied, b"Bearer "+self.server.token):
            self.reply(401,{"error":"Authentication required."})
            return False
        return True
    def read_json(self, limit=LIMIT):
        length=int(self.headers.get("Content-Length","0"))
        if not 0 < length <= limit or self.headers.get_content_type()!="application/json":
            raise ValueError("Expected bounded JSON request.")
        self.connection.settimeout(120 if limit==MAX_QUEUE else 8)
        read_started=time.monotonic();body=self.rfile.read(length)
        self.activity_phases['bodyReadMs']=(time.monotonic()-read_started)*1000
        parse_started=time.monotonic()
        try: return json.loads(body)
        finally: self.activity_phases['jsonParseMs']=(time.monotonic()-parse_started)*1000
    def _do_GET(self):
        if self.path in ASSETS:
            path,mime=ASSETS[self.path]
            content=path.read_bytes()
            if self.path=='/': content=content.replace(b'{{COMPANION_VERSION}}',VERSION.encode('ascii'))
            self.send_data(200,content,mime)
            return
        if not self.authorized(): return
        if self.path=="/api/worker/status":
            try:
                engine=PiEngine(self.server.processing)
                self.reply(200,fast_worker_status(self.server))
            except (OSError,ValueError,WorkerError,TypeError): self.reply(409,{"error":"Saved worker state could not be read. Existing progress is preserved."})
        elif self.path=="/api/engine/status":
            self.reply(200,fast_worker_status(self.server)['engine'])
        elif self.path=="/api/update/status":
            self.reply(200,self.server.updates.status())
        elif self.path=="/api/processing/import-status":
            self.reply(200,self.server.imports.status())
        elif self.path=="/api/processing/status":
            self.reply(200,fast_worker_status(self.server)['processing'])
        elif self.path=="/api/processing/results":
            self.reply(200,self.server.processing.results())
        elif self.path=="/api/processing/timing":
            try: self.reply(200,self.server.processing.timing_capture())
            except (OSError,ValueError,WorkerError,TypeError): self.reply(409,{"error":"Start a timing capture first, or wait for its first saved sample."})
        elif self.path=="/api/worker/diagnostic":
            try:
                engine=PiEngine(self.server.processing)
                self.reply(200,engine.diagnostic() if engine.config() else self.server.worker.diagnostic())
            except (OSError,ValueError,WorkerError,TypeError): self.reply(409,{"error":"Worker diagnostics could not be read. Existing progress is preserved."})
        elif self.path=="/api/worker/reviews":
            try:
                engine=PiEngine(self.server.processing)
                self.reply(200,{'reviews':engine.reviews()} if engine.config() else {"reviews":self.server.worker.reviews()})
            except (OSError,ValueError,WorkerError,TypeError): self.reply(409,{"error":"Review details could not be read."})
        elif self.path=="/api/worker/results":
            try:
                output=self.server.worker.download()
                self.send_response(200)
                self.send_header("Content-Type","application/json")
                self.send_header("Content-Disposition",'attachment; filename="xflushx-pi-location-results.json"')
                self.send_header("Content-Length",str(output.stat().st_size))
                self.send_header("Cache-Control","no-store")
                self.send_header("X-Content-Type-Options","nosniff")
                self.end_headers()
                with open(output,"rb") as source:
                    while True:
                        chunk=source.read(65536)
                        if not chunk: break
                        self.wfile.write(chunk)
            except WorkerError as error: self.reply(error.status,{"error":str(error)})
            except (OSError,ValueError,TypeError): self.reply(409,{"error":"Results could not be prepared. Existing progress is preserved."})
        elif self.path in ('/api/status','/api/status?charts=1'):
            engine=PiEngine(self.server.processing);cfg=engine.config();cache=getattr(self.server,'dashboard_cache',None)
            pending=False;failed=False
            if cfg and cache:
                snapshot,pending,failed=cache.snapshot(request=self.path.endswith('?charts=1'))
                received=snapshot['capturedAt'] if snapshot else None
            else:
                row=self.server.db.execute('SELECT body,received FROM snapshot WHERE id=1').fetchone()
                snapshot=json.loads(row[0]) if row else None;received=row[1] if row else None
            inbox=self.server.db.execute('SELECT id,url,kind,submitted,reviewed FROM inbox ORDER BY reviewed IS NOT NULL,submitted DESC LIMIT 200').fetchall()
            rules=dict(enabled=cfg['policy']['enabled'],matchConnectedVia=cfg['policy']['matchConnectedVia'],missingLocationAction=cfg['policy']['missingLocationAction'],labels=[row['label'] for row in cfg['policy']['rules']]) if cfg else snapshot.get('rules') if snapshot else None
            self.reply(200,dict(snapshot=snapshot,receivedAt=received,chartsPending=pending,chartsFailed=failed,piMode=bool(cfg),rules=rules,inbox=[dict(zip(('id','url','kind','submitted','reviewed'),row)) for row in inbox]))
        else: self.reply(404,{"error":"Not found."})
    def _do_POST(self):
        if not self.authorized(): return
        try:
            d=self.read_json(MAX_QUEUE if self.path in ("/api/worker/queue","/api/processing/setup","/api/update/install") else SNAPSHOT_LIMIT if self.path=="/api/snapshot" else LIMIT)
            if self.server.imports.running() and self.path in ("/api/update/install","/api/update/github-install","/api/processing/command","/api/processing/queue-locations","/api/processing/profile-template","/api/worker/queue","/api/worker/select","/api/worker/command","/api/snapshot","/api/inbox","/api/review","/api/delete-reviewed"):
                raise WorkerError("Wait for the setup import to finish. Progress is shown beside Import processing setup.")
            db=self.server.db
            now=int(time.time()*1000)
            engine=PiEngine(self.server.processing)
            if self.path=="/api/hybrid/acquire":
                self.reply(200,engine.acquire(d))
            elif self.path=="/api/hybrid/handoff":
                self.reply(200,engine.handoff(d))
            elif self.path=="/api/engine/action":
                self.reply(200,engine.actions(d))
            elif self.path=="/api/hybrid/exchange":
                if self.server.imports.running(): raise WorkerError('Setup import is still running. Submissions remain saved in Chrome.')
                self.reply(200,engine.exchange(d))
            elif self.path in ("/api/engine/command","/api/hybrid/command"):
                if self.path=="/api/engine/command":
                    cfg=engine.config()
                    if not cfg: raise WorkerError('Connect Chrome in Pi companion mode first.')
                    d={**d,'owner':cfg['owner'],'viewer':cfg['viewer']}
                self.reply(200,engine.command(d))
            elif self.path=="/api/engine/policy":
                self.reply(200,engine.policy(d))
            elif self.path=="/api/engine/dispatch":
                self.reply(200,engine.dispatch(d))
            elif self.path=="/api/update/check":
                self.reply(202,self.server.updates.check_github())
            elif self.path=="/api/update/github-install":
                self.reply(202,self.server.updates.download_github())
            elif self.path=="/api/update/install":
                result=self.server.updates.install(d)
                self.server.restart_at=time.monotonic()+1
                self.reply(200,result)
            elif self.path=="/api/dashboard/accounts":
                self.reply(200,self.server.processing.accounts(d))
            elif self.path=="/api/processing/setup":
                if 'policy' in d and self.server.processing._running():
                    self.server.processing.command({'action':'pause'})
                    raise WorkerError('The previous processing worker is pausing safely. Automatic setup will retry; saved progress is preserved.')
                self.reply(202,self.server.imports.start(d))
            elif self.path=="/api/processing/command":
                cfg=engine.config()
                if cfg:
                    if d.get('action') not in ('start','resume','pause','stop','configure'): raise WorkerError('Unsupported processing action.',400)
                    discovery=d.get('discoveryEnabled',True);followers=d.get('followersEnabled',True)
                    if type(discovery) is not bool or type(followers) is not bool: raise WorkerError('Invalid processing options.',400)
                    if d['action'] in ('pause','stop'): discovery=False;followers=False
                    self.server.db.execute('UPDATE aux_config SET discovery=?,followers=? WHERE id=1',(int(discovery),int(followers)));self.server.db.commit()
                    if d['action'] in ('start','resume') and (not cfg['active'] or not self.server.processing._running()): engine.command(dict(d,owner=cfg['owner'],viewer=cfg['viewer']))
                self.reply(200,self.server.processing.status() if cfg else self.server.processing.command(d))
            elif self.path=="/api/processing/profile-template":
                self.reply(200,self.server.processing.profile_template(d))
            elif self.path=="/api/processing/queue-locations":
                self.reply(200,self.server.processing.queue_locations())
            elif self.path=="/api/processing/timing":
                self.reply(200,self.server.processing.timing_capture(d))
            elif self.path=="/api/processing/claim-location":
                def claim_location():
                    task=engine.claim(commit=False,location_only=True)
                    cfg=engine.config();gate=max(cfg['nextAt'] if cfg else 0,self.server.processing.config()[4])
                    shared=self.server.worker.root/'shared-x-cooldown.jsonl'
                    if shared.exists():
                        if shared.stat().st_size>1024*1024: raise WorkerError('Shared cooldown journal needs maintenance.')
                        with open(shared,encoding='utf-8') as file: gate=max([gate]+[json.loads(line).get('until',0) for line in file if line.strip()])
                    return dict(task=task,notBefore=gate)
                self.reply(200,self.server.processing.claim_response(d.get('requestId'),claim_location))
            elif self.path=="/api/processing/claim":
                claim_started=time.monotonic();self.server.processing.claim_steps={}
                def claim_next():
                    cfg=engine.config();counter=getattr(self.server,'engine_turn',0);self.server.engine_turn=counter+1
                    task=engine.claim(commit=False) if cfg and (counter%4!=3 or engine.location_schedule()['due']) else None
                    auxiliary_started=time.monotonic()
                    result={'task':task} if task else self.server.processing.claim(commit=False)
                    if not task: self.server.processing.claim_steps['auxiliaryMs']=round((time.monotonic()-auxiliary_started)*1000,3)
                    if cfg and result.get('task'): result['task']['viewer']=cfg['viewer']
                    if cfg and cfg['active'] and not result.get('task') and not result.get('stop'): result['waitMs']=min(1000,result.get('waitMs',1000))
                    return result
                result=self.server.processing.claim_response(d.get('requestId'),claim_next)
                self.reply(200,{**result,'serverTiming':{**self.server.processing.claim_steps,'serverMs':round((time.monotonic()-claim_started)*1000,3)}})
            elif self.path=="/api/processing/complete":
                result_started=time.monotonic()
                result=engine.complete(d) if d.get('engine') else self.server.processing.complete(d)
                cfg=engine.config();gate=max(cfg['nextAt'] if cfg else 0,self.server.processing.config()[4] if self.server.processing.config() else 0)
                self.reply(200,{**result,'notBefore':gate,'serverTiming':{'resultServerMs':round((time.monotonic()-result_started)*1000,3)}})
            elif self.path=="/api/worker/queue":
                self.reply(200,self.server.worker.upload(d))
            elif self.path=="/api/worker/select":
                self.reply(200,self.server.worker.select(d.get("batch")))
            elif self.path=="/api/worker/command":
                cfg=engine.config()
                if cfg: engine.command(dict(d,owner=cfg['owner'],viewer=cfg['viewer']))
                self.reply(200,dict(engine.worker_status(),engine=engine.status(),processing=self.server.processing.status()) if cfg else self.server.worker.command(d.get("action")))
            elif self.path=="/api/snapshot":
                snapshot=clean_snapshot(d)
                db.execute("INSERT INTO snapshot VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,received=excluded.received",(json.dumps(snapshot),now))
                db.commit()
                self.reply(200,{"receivedAt":now})
            elif self.path=="/api/inbox":
                url,kind=canonical_url(d["url"])
                if db.execute("SELECT COUNT(*) FROM inbox").fetchone()[0]>=10000 and not db.execute("SELECT 1 FROM inbox WHERE url=?",(url,)).fetchone():
                    self.reply(409,{"error":"Inbox full; remove reviewed items first."});return
                cursor=db.execute("INSERT OR IGNORE INTO inbox(url,kind,submitted) VALUES(?,?,?)",(url,kind,now))
                db.commit()
                self.reply(200,{"added":cursor.rowcount==1,"url":url})
            elif self.path=="/api/review":
                db.execute("UPDATE inbox SET reviewed=? WHERE id=?",(now,num(d["id"])))
                db.commit();self.reply(200,{"ok":True})
            elif self.path=="/api/delete-reviewed":
                db.execute("DELETE FROM inbox WHERE reviewed IS NOT NULL")
                db.commit();self.reply(200,{"ok":True})
            else: self.reply(404,{"error":"Not found."})
        except WorkerError as error:
            self.reply(error.status,{"error":str(error)})
        except OSError:
            self.reply(409,{"error":"Local worker files could not be accessed. Existing data is preserved."})
        except (ValueError,TypeError,KeyError,AttributeError,OverflowError):
            self.reply(400,{"error":"Invalid request. Check the URL or snapshot schema."})

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--bind",default="127.0.0.1")
    parser.add_argument("--port",default=8765,type=int)
    parser.add_argument("--db",required=True)
    parser.add_argument("--worker-state-root",default=str(Path.home()/".local/share/xflushx-location-worker"))
    parser.add_argument("--worker-credentials",default=str(Path.home()/".config/xflushx-probe/credentials.json"))
    parser.add_argument("--worker-node",default=None)
    args=parser.parse_args()
    token=os.environ.get("XFLUSHX_TOKEN","")
    if len(token)<32 or not token.isascii():
        parser.error("Set XFLUSHX_TOKEN to a random ASCII secret of at least 32 characters.")
    os.umask(0o077)
    with sqlite3.connect(args.db) as db:
        # WAL allows readers alongside durable worker commits. FULL retains crash durability.
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('PRAGMA synchronous=FULL')
        initialize(db)
        with CompanionHTTPServer((args.bind,args.port),Handler) as server:
            server.token=token.encode()
            server.db=db
            server.worker=WorkerControl(args.worker_state_root,ROOT.parent,args.worker_credentials,args.worker_node)
            server.updates=UpdateControl(ROOT.parent,server.worker.node)
            local_host=args.bind if args.bind!='0.0.0.0' else '127.0.0.1'
            server.processing=ProcessingControl(db,server.worker,'http://'+local_host+':'+str(args.port),token)
            server.activity_timing=ServerActivityTiming()
            server.processing.timing_observer=server.activity_timing
            server.imports=ProcessingImport(args.db,server.processing)
            server.dashboard_cache=DashboardReadCache(args.db,server.processing,server.activity_timing)
            server.dashboard_cache.start()
            print(f"xflushx companion listening on {args.bind}:{args.port}",flush=True)
            try: server.serve_forever()
            finally: server.dashboard_cache.close()

if __name__=="__main__":
    main()
