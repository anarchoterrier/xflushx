"""Durable Pi discovery/follower work. Stores IDs/counts/relations, never X credentials or post text."""
import hashlib
import json
import os
import re
import subprocess
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from contextlib import closing
from urllib.parse import urlsplit, parse_qs
from worker_control import WorkerError, read_json, atomic_json, pid_exists, MAX_QUEUE

ID = re.compile(r'[0-9]{1,25}\Z')
HANDLE = re.compile(r'[A-Za-z0-9_]{1,15}\Z')
OPS = ('UserTweets','TweetDetail','Followers')


def ident(value): return isinstance(value,str) and bool(ID.fullmatch(value))
def stamp(value): return type(value) is int and 0 <= value <= 10**15

def recipe(value, operation):
    if not isinstance(value,dict): return None
    name=value.get('queryName') or value.get('operation')
    if name not in (('UserTweets','UserOriginalsTimeline') if operation=='UserTweets' else ('UserByScreenName',) if operation=='Followers' else ('TweetDetail',)): return None
    origin=value.get('origin')
    query=value.get('queryId')
    if origin not in ('https://x.com','https://twitter.com','https://api.x.com') or not isinstance(query,str) or not re.fullmatch(r'[-_A-Za-z0-9]{5,100}',query): return None
    prefix='/graphql/' if origin=='https://api.x.com' else '/i/api/graphql/'
    if value.get('path') != prefix+query+'/'+name: return None
    result=dict(operation=operation,queryName=name,origin=origin,path=prefix+query+'/'+name,queryId=query)
    for key in ('variables','features','fieldToggles'):
        fields=value.get(key,{})
        if not isinstance(fields,dict) or len(fields)>120: return None
        clean={}
        for field,item in fields.items():
            if not isinstance(field,str) or not re.fullmatch(r'[A-Za-z0-9_]{1,160}',field) or re.search('cookie|authorization|csrf|password|secret|token',field,re.I): continue
            if field=='cursor': continue
            if item is None or type(item) in (bool,int) and (type(item) is bool or abs(item)<=10**15) or isinstance(item,str) and len(item)<=4096: clean[field]=item
        result[key]=clean
    return result


def clean_post(value):
    if not isinstance(value,dict) or not ident(value.get('postId')): raise WorkerError('Invalid reply relation.',400)
    if value.get('conflicted') is True: return {'postId':value['postId'],'conflicted':True}
    if not ident(value.get('userId')) or not isinstance(value.get('handle'),str) or not HANDLE.fullmatch(value['handle']): raise WorkerError('Invalid reply author.',400)
    for key in ('parent','conversationId'):
        if value.get(key) is not None and not ident(value[key]): raise WorkerError('Invalid reply ancestry.',400)
    return dict(postId=value['postId'],userId=value['userId'],handle=value['handle'].lower(),parent=value.get('parent'),conversationId=value.get('conversationId'),conflicted=False)


class ProcessingControl:
    def __init__(self,db,worker,origin,token):
        self.db=db;self.worker=worker;self.origin=origin;self.token=token;self.process=None;self.last_tick=0;self.local_issue=''
        self.directory=worker.root/'processing';self.directory.mkdir(exist_ok=True,mode=0o700)
        db.executescript('''
        CREATE TABLE IF NOT EXISTS aux_config(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'stopped', discovery INTEGER NOT NULL DEFAULT 1, followers INTEGER NOT NULL DEFAULT 1, next_slot INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS aux_cache(user_id TEXT PRIMARY KEY,handle TEXT,status TEXT,label TEXT,via TEXT,checked_at INTEGER,accuracy INTEGER,source TEXT);
        CREATE INDEX IF NOT EXISTS aux_cache_status ON aux_cache(status);
        CREATE TABLE IF NOT EXISTS aux_profiles(user_id TEXT PRIMARY KEY,count INTEGER,at INTEGER);
        CREATE TABLE IF NOT EXISTS aux_seed(user_id TEXT PRIMARY KEY,handle TEXT,at INTEGER,tool INTEGER,based TEXT,via TEXT,region TEXT);
        CREATE TABLE IF NOT EXISTS aux_mute(user_id TEXT PRIMARY KEY,handle TEXT,at INTEGER,tool INTEGER,based TEXT,via TEXT,region TEXT);
        CREATE TABLE IF NOT EXISTS aux_allow(user_id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS aux_task(id INTEGER PRIMARY KEY,token TEXT,op TEXT,target TEXT,handle TEXT,source TEXT,root TEXT,cursor TEXT,cursor_hash TEXT,state TEXT,lease TEXT,at INTEGER DEFAULT 0,attempts INTEGER DEFAULT 0,reason TEXT,UNIQUE(token,op,target,cursor_hash));
        CREATE INDEX IF NOT EXISTS aux_task_claim ON aux_task(token,state,op,id);
        CREATE INDEX IF NOT EXISTS aux_task_profile ON aux_task(op,target,state);
        CREATE TABLE IF NOT EXISTS aux_op(op TEXT PRIMARY KEY,next_at INTEGER DEFAULT 0,interval_ms INTEGER DEFAULT 10000,quota TEXT DEFAULT '[]',paused TEXT DEFAULT '',failures INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS aux_relation(token TEXT,root TEXT,post TEXT,body TEXT,PRIMARY KEY(token,root,post));
        CREATE TABLE IF NOT EXISTS aux_author(token TEXT,user_id TEXT,handle TEXT,post TEXT,root TEXT,source TEXT,found_at INTEGER,was_cached INTEGER,excluded INTEGER,PRIMARY KEY(token,user_id));
        CREATE TABLE IF NOT EXISTS aux_location_job(user_id TEXT PRIMARY KEY,batch TEXT);
        CREATE TABLE IF NOT EXISTS aux_cursor(name TEXT PRIMARY KEY,offset INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS aux_claim_receipt(request_id TEXT PRIMARY KEY,body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS aux_source_priority(user_id TEXT PRIMARY KEY,priority INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS aux_author_source(token TEXT,user_id TEXT,source TEXT,PRIMARY KEY(token,user_id,source));
        CREATE TABLE IF NOT EXISTS aux_inherited_priority(token TEXT,user_id TEXT,source TEXT,PRIMARY KEY(token,user_id,source));
        CREATE VIEW IF NOT EXISTS aux_lookup_priority AS SELECT x.token,x.user_id FROM aux_author_source x JOIN aux_source_priority p ON p.user_id=x.source JOIN aux_author a ON a.token=x.token AND a.user_id=x.user_id WHERE p.priority=1 AND a.excluded=0 UNION SELECT x.token,x.user_id FROM aux_inherited_priority x JOIN aux_source_priority p ON p.user_id=x.source WHERE p.priority=1 AND NOT EXISTS(SELECT 1 FROM aux_allow e WHERE e.user_id=x.user_id);
        ''')
        db.execute('INSERT OR IGNORE INTO aux_author_source SELECT token,user_id,source FROM aux_author')
        for op in OPS: db.execute('INSERT OR IGNORE INTO aux_op(op) VALUES(?)',(op,))
        db.commit()
        initialize_engine(db)

    def config(self):
        row=self.db.execute('SELECT body,state,discovery,followers,next_slot FROM aux_config WHERE id=1').fetchone()
        return (json.loads(row[0]),row[1],bool(row[2]),bool(row[3]),row[4]) if row else None

    def _running(self):
        if self.process is not None:
            if self.process.poll() is None: return True
            self.process=None
        try:
            pid=read_json(self.directory/'worker.lock',1024).get('pid')
            return type(pid) is int and pid>0 and pid_exists(pid)
        except (OSError,ValueError,WorkerError): return False

    def _task(self,token,op,target,handle='',source='',root='',cursor='',state='pending'):
        self._status_cache=None
        if op not in OPS or not ident(target) or not isinstance(cursor,str) or len(cursor)>4096: raise WorkerError('Invalid processing task.',400)
        digest=hashlib.sha256(cursor.encode()).hexdigest()
        self.db.execute('INSERT OR IGNORE INTO aux_task(token,op,target,handle,source,root,cursor,cursor_hash,state) VALUES(?,?,?,?,?,?,?,?,?)',(token,op,target,handle,source,root,cursor,digest,state))

    def _cache(self,row,source='chrome'):
        self._status_cache=None
        if not isinstance(row,dict) or not ident(row.get('userId')) or not isinstance(row.get('handle'),str) or not HANDLE.fullmatch(row['handle']) or row.get('status') not in ('known','missing','failed','interrupted','rate-limited','server-busy') or not stamp(row.get('checkedAt',0)): raise WorkerError('Invalid cached account.',400)
        label=row.get('label','');via=row.get('connectedVia','')
        if not isinstance(label,str) or len(label)>200 or not isinstance(via,str) or len(via)>300: raise WorkerError('Invalid cached location.',400)
        accuracy=row.get('locationAccurate');accuracy=int(accuracy) if type(accuracy) is bool else None
        self.db.execute('''INSERT INTO aux_cache VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET handle=excluded.handle,status=excluded.status,label=excluded.label,via=excluded.via,checked_at=excluded.checked_at,accuracy=excluded.accuracy,source=CASE WHEN excluded.checked_at=aux_cache.checked_at THEN aux_cache.source ELSE excluded.source END WHERE excluded.checked_at>=aux_cache.checked_at AND (aux_cache.status NOT IN ('known','missing') OR excluded.status IN ('known','missing')) AND (excluded.checked_at>aux_cache.checked_at OR excluded.status!=aux_cache.status OR excluded.handle!=aux_cache.handle OR excluded.label!=aux_cache.label OR excluded.via!=aux_cache.via OR excluded.accuracy IS NOT aux_cache.accuracy)''',(row['userId'],row['handle'].lower(),row['status'],label,via,row.get('checkedAt',0),accuracy,source))

    def _profile(self,row):
        self._status_cache=None
        if not isinstance(row,dict) or not ident(row.get('userId')) or type(row.get('followersCount')) is not int or not 0<=row['followersCount']<=10**15 or not stamp(row.get('observedAt')) or row['observedAt']<=0: raise WorkerError('Invalid follower count.',400)
        self.db.execute('INSERT INTO aux_profiles VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET count=excluded.count,at=excluded.at WHERE excluded.at>aux_profiles.at',(row['userId'],row['followersCount'],row['observedAt']))
        self.db.execute("UPDATE aux_task SET state='done',reason='passive-count' WHERE op='Followers' AND target=? AND state='pending'",(row['userId'],))

    def setup(self,value,progress=None):
        if self._running(): raise WorkerError('Pause processing before refreshing its setup.')
        if not isinstance(value,dict) or value.get('schema')!=1 or value.get('kind')!='xflushx-pi-processing' or not isinstance(value.get('token'),str) or not re.fullmatch(r'[A-Za-z0-9-]{16,80}',value['token']) or not ident(value.get('viewer')): raise WorkerError('Choose a Pi processing setup exported from Chrome.',400)
        for key in ('cache','profiles','followers','exceptions','seeds','tasks','relations'):
            if not isinstance(value.get(key),list) or len(value[key])>200000: raise WorkerError('Invalid processing setup size.',400)
        def importing(key):
            values=value.get(key,value['seeds'] if key=='mutes' else [])
            if not isinstance(values,list) or len(values)>200000: raise WorkerError('Invalid processing setup size.',400)
            if progress: progress(key,0,len(values))
            for index,item in enumerate(values,1):
                yield item
                if progress and index%250==0: progress(key,index,len(values))
            if progress: progress(key,len(values),len(values))
        token=value['token'];recipes={op:safe for op in ('UserTweets','TweetDetail') if (safe:=recipe(value.get('recipes',{}).get(op),op))}
        config=dict(token=token,viewer=value['viewer'],createdAt=value.get('createdAt',0),recipes=recipes)
        previous=self.config()
        if previous and previous[0]['viewer']!=value['viewer']: raise WorkerError('This Pi is bound to another X account. Use a separate data directory for another account.')
        if previous and previous[0].get('recipes',{}).get('Followers'): config['recipes']['Followers']=previous[0]['recipes']['Followers']
        try:
            with self.db:
                self.db.execute("INSERT INTO aux_config(id,body,state) VALUES(1,?,'stopped') ON CONFLICT(id) DO UPDATE SET body=excluded.body,state='stopped'",(json.dumps(config),))
                if previous and previous[0]['token']!=token:
                    # Preserve Pi-only tasks and completed pages when upgrading an older handoff.
                    old_token=previous[0]['token']
                    self.db.execute("INSERT OR IGNORE INTO aux_task(token,op,target,handle,source,root,cursor,cursor_hash,state,reason) SELECT ?,op,target,handle,source,root,cursor,cursor_hash,CASE WHEN state='running' THEN 'review' ELSE state END,reason FROM aux_task WHERE token=?",(token,old_token))
                    self.db.execute('INSERT OR IGNORE INTO aux_relation SELECT ?,root,post,body FROM aux_relation WHERE token=?',(token,old_token))
                    self.db.execute('INSERT OR IGNORE INTO aux_author SELECT ?,user_id,handle,post,root,source,found_at,was_cached,excluded FROM aux_author WHERE token=?',(token,old_token))
                    self.db.execute('INSERT OR IGNORE INTO aux_author_source SELECT ?,user_id,source FROM aux_author_source WHERE token=?',(token,old_token))
                self.db.execute('DELETE FROM aux_seed');self.db.execute('DELETE FROM aux_allow');self.db.execute('DELETE FROM aux_mute');self.db.execute('DELETE FROM aux_source_priority');self.db.execute('DELETE FROM aux_inherited_priority')
                for user_id in importing('exceptions'):
                    if not ident(user_id): raise WorkerError('Invalid allowed account.',400)
                    self.db.execute('INSERT OR IGNORE INTO aux_allow VALUES(?)',(user_id,))
                for row in importing('cache'): self._cache(row)
                for row in importing('profiles'): self._profile(row)
                for row in importing('seeds'):
                    if not ident(row.get('userId')) or not isinstance(row.get('handle'),str) or not HANDLE.fullmatch(row['handle']) or row['userId']==value['viewer'] or self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(row['userId'],)).fetchone(): continue
                    labels=[row.get(key,'Location unavailable') for key in ('basedLabel','viaLabel','regionLabel')]
                    if any(not isinstance(label,str) or len(label)>200 for label in labels): raise WorkerError('Invalid mute source labels.',400)
                    self.db.execute('INSERT OR REPLACE INTO aux_seed VALUES(?,?,?,?,?,?,?)',(row['userId'],row['handle'].lower(),row.get('mutedAt',0),int(row.get('tool') is True),*labels))
                    priority=row.get('priority',0)
                    if type(priority) is not int or priority not in (0,1): raise WorkerError('Invalid discovery source priority.',400)
                    self.db.execute('INSERT OR REPLACE INTO aux_source_priority VALUES(?,?)',(row['userId'],priority))
                for row in importing('mutes'):
                    if not ident(row.get('userId')) or not isinstance(row.get('handle',''),str) or row.get('handle') and not HANDLE.fullmatch(row['handle']) or not stamp(row.get('mutedAt',0)): raise WorkerError('Invalid mute membership.',400)
                    labels=[row.get(key,'Location unavailable') for key in ('basedLabel','viaLabel','regionLabel')]
                    if any(not isinstance(label,str) or len(label)>200 for label in labels): raise WorkerError('Invalid mute location.',400)
                    self.db.execute('INSERT OR REPLACE INTO aux_mute VALUES(?,?,?,?,?,?,?)',(row['userId'],row.get('handle','').lower(),row.get('mutedAt',0),int(row.get('tool') is True),*labels))
                    if 'priority' in row:
                        if type(row['priority']) is not int or row['priority'] not in (0,1): raise WorkerError('Invalid source priority.',400)
                        self.db.execute('INSERT OR REPLACE INTO aux_source_priority VALUES(?,?)',(row['userId'],row['priority']))
                for task in importing('tasks'):
                    source=task.get('sourceId',task.get('id'))
                    if not ident(source) or not self.db.execute('SELECT 1 FROM aux_seed WHERE user_id=?',(source,)).fetchone(): continue
                    self._task(token,task.get('operation'),task.get('id'),task.get('handle',''),source,task.get('id') if task.get('operation')=='TweetDetail' else '',task.get('cursor',''),'done' if task.get('state')=='done' else 'pending')
                for row in self.db.execute('SELECT user_id,handle FROM aux_seed').fetchall(): self._task(token,'UserTweets',row[0],row[1],row[0])
                for row in importing('followers'):
                    if ident(row.get('userId')) and isinstance(row.get('handle'),str) and HANDLE.fullmatch(row['handle']) and not self.db.execute('SELECT 1 FROM aux_profiles WHERE user_id=?',(row['userId'],)).fetchone(): self._task(token,'Followers',row['userId'],row['handle'].lower())
                priorities=value.get('locationPriorities',[])
                if not isinstance(priorities,list) or len(priorities)>200000: raise WorkerError('Invalid location priorities.',400)
                for item in priorities:
                    if not ident(item.get('userId')) or not ident(item.get('sourceId')): raise WorkerError('Invalid priority account.',400)
                    if item['userId']!=value['viewer'] and self.db.execute('SELECT 1 FROM aux_source_priority WHERE user_id=? AND priority=1',(item['sourceId'],)).fetchone(): self.db.execute('INSERT OR IGNORE INTO aux_inherited_priority VALUES(?,?,?)',(token,item['userId'],item['sourceId']))
                for relation in importing('relations'):
                    if not ident(relation.get('rootId')): raise WorkerError('Invalid saved reply root.',400)
                    post=clean_post(relation.get('post'))
                    self.db.execute('INSERT OR IGNORE INTO aux_relation VALUES(?,?,?,?)',(token,relation['rootId'],post['postId'],json.dumps(post)))
                self.db.execute("UPDATE aux_op SET paused=''")
                if 'policy' in value: PiEngine(self).install(value)
                if progress: progress('committing',0,1)
        except Exception:
            self.db.rollback();raise
        self.write_priorities()
        return self.status()

    def write_priorities(self):
        config=self.config()
        if not config: return
        ids=[row[0] for row in self.db.execute('SELECT user_id FROM aux_lookup_priority WHERE token=? ORDER BY user_id',(config[0]['token'],))]
        try: atomic_json(self.worker.root/'location-priorities.json',{'schema':1,'viewer':config[0]['viewer'],'priorities':ids})
        except OSError: self.local_issue='Discovery priority could not be saved; existing queues are preserved.'

    def ingest_locations(self):
        config=self.config()
        for name in self.worker._names():
            directory=self.worker._dir(name);file=directory/'journal.jsonl'
            indexed=self.db.execute('SELECT 1 FROM aux_cursor WHERE name=?',('batch-index:'+name,)).fetchone()
            if not indexed and (directory/'batch.json').exists():
                batch=read_json(directory/'batch.json',MAX_QUEUE)
                if batch.get('kind')!='xflushx-location-work' or not isinstance(batch.get('jobs'),list) or len(batch['jobs'])>100000: raise WorkerError('Invalid saved location batch.')
                with self.db:
                    for job in batch['jobs']:
                        if not ident(job.get('userId')): raise WorkerError('Invalid saved location identity.')
                        self.db.execute('INSERT OR IGNORE INTO aux_location_job VALUES(?,?)',(job['userId'],name))
                    self.db.execute('INSERT INTO aux_cursor VALUES(?,1)',('batch-index:'+name,))
            if not file.exists(): continue
            old=self.db.execute('SELECT offset FROM aux_cursor WHERE name=?',(name,)).fetchone();offset=old[0] if old else 0
            if file.stat().st_size==offset: continue
            if file.stat().st_size<offset: raise WorkerError('Location journal changed unexpectedly; cache overlay is preserved.')
            with open(file,'rb') as source:
                source.seek(offset)
                with self.db:
                    for _ in range(500):
                        line=source.readline(4097)
                        if not line or not line.endswith(b'\n'): break
                        if len(line)>4096: raise WorkerError('Invalid location checkpoint.')
                        event=json.loads(line)
                        if event.get('type')=='result':
                            record=event.get('record',{})
                            if record.get('userId')!=event.get('userId'): raise WorkerError('Location identity mismatch.')
                            self._cache(record,'pi')
                            if config and not self.db.execute('SELECT 1 FROM aux_profiles WHERE user_id=?',(record['userId'],)).fetchone(): self._task(config[0]['token'],'Followers',record['userId'],record['handle'])
                        offset=source.tell()
                    self.db.execute('INSERT INTO aux_cursor VALUES(?,?) ON CONFLICT(name) DO UPDATE SET offset=excluded.offset',(name,offset))

    def status(self):
        config=self.config();key=(config[0]['token'],config[1],config[2],config[3]) if config else None
        now=time.monotonic();cached=getattr(self,'_status_cache',None)
        if not cached or cached[0]!=key or now-cached[1]>=2:
            cached=(key,now,self._status_uncached());self._status_cache=cached
        result=dict(cached[2])
        result['operations']={op:dict(nextAt=at,intervalSeconds=interval/1000,quota=json.loads(quota),pauseReason=paused) for op,at,interval,quota,paused in self.db.execute('SELECT op,next_at,interval_ms,quota,paused FROM aux_op')}
        running=self._running();result['running']=running
        result['state']='pausing' if running and config and config[1]!='running' else 'interrupted' if not running and config and config[1]=='running' else config[1] if config else 'needs-setup'
        result['localIssue']=self.local_issue
        return result

    def _status_uncached(self):
        config=self.config();ops={}
        for op in OPS:
            next_at,interval,quota,paused=self.db.execute('SELECT next_at,interval_ms,quota,paused FROM aux_op WHERE op=?',(op,)).fetchone()
            ops[op]=dict(nextAt=next_at,intervalSeconds=interval/1000,quota=json.loads(quota),pauseReason=paused)
        counts={}
        for op,state,count in self.db.execute('SELECT op,state,count(*) FROM aux_task WHERE token=? GROUP BY op,state',(config[0]['token'] if config else '',)).fetchall(): counts.setdefault(op,{})[state]=count
        cache=dict(self.db.execute('SELECT status,count(*) FROM aux_cache GROUP BY status').fetchall())
        authors=self.db.execute('SELECT count(*),coalesce(sum(was_cached),0),coalesce(sum(excluded),0) FROM aux_author WHERE token=?',(config[0]['token'] if config else '',)).fetchone()
        running=self._running()
        return dict(priorityLocations=self.db.execute('SELECT count(*) FROM aux_lookup_priority p JOIN aux_author a ON a.token=p.token AND a.user_id=p.user_id LEFT JOIN aux_cache c ON c.user_id=p.user_id LEFT JOIN aux_location_job j ON j.user_id=p.user_id WHERE p.token=? AND a.excluded=0 AND c.user_id IS NULL AND j.user_id IS NULL',(config[0]['token'] if config else '',)).fetchone()[0],localIssue=self.local_issue,configured=bool(config),running=running,state=('pausing' if running and config and config[1]!='running' else 'interrupted' if not running and config and config[1]=='running' else config[1] if config else 'needs-setup'),discoveryEnabled=config[2] if config else True,followersEnabled=config[3] if config else True,recipes={op:bool(config and config[0]['recipes'].get(op)) for op in ('UserTweets','TweetDetail')},operations=ops,tasks=counts,authors=authors[0],previouslyCached=authors[1],excluded=authors[2],waitingLocations=self.db.execute("SELECT count(*) FROM aux_author a LEFT JOIN aux_cache c ON a.user_id=c.user_id LEFT JOIN aux_location_job j ON j.user_id=a.user_id WHERE a.token=? AND a.excluded=0 AND c.user_id IS NULL AND j.user_id IS NULL",(config[0]['token'] if config else '',)).fetchone()[0],cache=cache,cacheTotal=sum(cache.values()),cacheSetupPresent=bool(config),followersCached=self.db.execute('SELECT count(*) FROM aux_profiles').fetchone()[0])

    def command(self,value):
        action=value.get('action')
        if action not in ('start','pause','resume','stop','configure'): raise WorkerError('Unsupported processing action.',400)
        config=self.config()
        if not config: raise WorkerError('Import Pi processing setup from Chrome first.')
        if action=='configure':
            discovery=value.get('discoveryEnabled',config[2]);followers=value.get('followersEnabled',config[3])
            if type(discovery) is not bool or type(followers) is not bool: raise WorkerError('Invalid processing options.',400)
            self.db.execute('UPDATE aux_config SET discovery=?,followers=? WHERE id=1',(int(discovery),int(followers)));self.db.commit()
            return self.status()
        if action in ('pause','stop'):
            self.db.execute('UPDATE aux_config SET state=? WHERE id=1',('paused' if action=='pause' else 'stopped',));self.db.commit();atomic_json(self.directory/'stop-request.json',{'stop':True});return self.status()
        discovery=value.get('discoveryEnabled',config[2]);followers=value.get('followersEnabled',config[3])
        if type(discovery) is not bool or type(followers) is not bool: raise WorkerError('Invalid processing options.',400)
        if not self.worker.credentials.is_file() or not self.worker.node: raise WorkerError('The local credential file or Node worker is missing.',503)
        self.db.execute("UPDATE aux_config SET state='running',discovery=?,followers=? WHERE id=1",(int(discovery),int(followers)))
        self.db.execute("UPDATE aux_op SET paused=''");self.db.commit()
        if not self._running():
            # In-flight requests from an exited worker are never silently repeated.
            self.db.execute("UPDATE aux_task SET state='review',reason='interrupted-request' WHERE state='running'");self.db.commit()
            script=self.worker.code_root/'companion/processing-worker.cjs'
            args=[self.worker.node,str(script),'--credentials-file',str(self.worker.credentials),'--template',str(self.worker.template),'--state',str(self.directory),'--recover-lock']
            with open(self.directory/'worker.log','ab',buffering=0) as log:
                self.process=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=log,stderr=log,cwd=str(self.worker.code_root),start_new_session=True)
                self.process.stdin.write(json.dumps({'origin':self.origin,'token':self.token}).encode());self.process.stdin.close()
        return self.status()

    def profile_template(self,value):
        if self._running(): raise WorkerError('Pause processing before updating its request template.')
        config=self.config()
        if not config: raise WorkerError('Import processing setup first.')
        text=value.get('url')
        if not isinstance(text,str) or len(text)>32768: raise WorkerError('Enter the successful UserByScreenName Request URL only.',400)
        url=urlsplit(text.strip())
        match=re.fullmatch(r'/(?:i/api/)?graphql/([-_A-Za-z0-9]{5,100})/UserByScreenName',url.path)
        if not match or url.scheme!='https' or url.netloc not in ('api.x.com','x.com','twitter.com') or url.fragment: raise WorkerError('Unsupported profile request URL.',400)
        query=parse_qs(url.query,keep_blank_values=True,max_num_fields=3)
        if any(key not in ('variables','features','fieldToggles') or len(values)!=1 for key,values in query.items()): raise WorkerError('Unsupported profile parameters.',400)
        fields={key:json.loads(query.get(key,['{}'])[0]) for key in ('variables','features','fieldToggles')}
        public=recipe(dict(operation='Followers',queryName='UserByScreenName',origin=url.scheme+'://'+url.netloc,path=url.path,queryId=match[1],**fields),'Followers')
        if not public: raise WorkerError('Invalid profile request template.',400)
        public['variables'].pop('screenName',None)
        body=config[0];body['recipes']['Followers']=public
        self.db.execute('UPDATE aux_config SET body=? WHERE id=1',(json.dumps(body),));self.db.commit();return self.status()

    def claim(self,commit=True):
        if commit:
            with self.db: return self._claim()
        return self._claim()

    def _claim(self):
        config=self.config();now=int(time.time()*1000)
        if not config or config[1]!='running': return {'task':None,'stop':True,'waitMs':3000}
        shared=self.worker.root/'shared-x-cooldown.jsonl'
        if shared.exists():
            if shared.stat().st_size>1024*1024: raise WorkerError('Shared cooldown journal needs maintenance.')
            with open(shared,encoding='utf-8') as source:
                until=max([0]+[json.loads(line).get('until',0) for line in source if line.strip()])
            if until>now: return {'task':None,'waitMs':min(10000,until-now)}
        if config[4]>now: return {'task':None,'waitMs':min(10000,config[4]-now)}
        eligible=[]
        for op in OPS:
            if op=='Followers' and not config[3] or op!='Followers' and (not config[2] or not config[0]['recipes'].get(op)): continue
            gate=self.db.execute('SELECT next_at,paused FROM aux_op WHERE op=?',(op,)).fetchone()
            if gate[0]<=now and not gate[1]: eligible.append(op)
        if not eligible: return {'task':None,'waitMs':3000}
        counter=self.db.execute("SELECT offset FROM aux_cursor WHERE name='scheduler-round-robin'").fetchone()
        index=counter[0] if counter else 0
        row=None
        for offset in range(3):
            selected=(index+offset)%3
            op=OPS[selected]
            if op not in eligible: continue
            row=self.db.execute("SELECT id,op,target,handle,source,root,cursor FROM aux_task WHERE token=? AND state='pending' AND op=? ORDER BY attempts,id LIMIT 1",(config[0]['token'],op)).fetchone()
            if row:
                self.db.execute("INSERT INTO aux_cursor VALUES('scheduler-round-robin',?) ON CONFLICT(name) DO UPDATE SET offset=excluded.offset",((selected+1)%3,))
                break
        if not row: return {'task':None,'waitMs':3000}
        task_id,op,target,handle,source,root,cursor=row
        if target==config[0]['viewer'] or self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(target,)).fetchone() or op!='Followers' and not self.db.execute('SELECT 1 FROM aux_seed WHERE user_id=?',(source,)).fetchone():
            self.db.execute("UPDATE aux_task SET state='done',reason='exception-or-source-restored' WHERE id=?",(task_id,));return {'task':None,'waitMs':1}
        if op=='UserTweets':
            current=self.db.execute('SELECT handle FROM aux_seed WHERE user_id=?',(target,)).fetchone()
            if current: handle=current[0]
        if op=='Followers' and self.db.execute('SELECT 1 FROM aux_profiles WHERE user_id=?',(target,)).fetchone():
            self.db.execute("UPDATE aux_task SET state='done',reason='cached-count' WHERE id=?",(task_id,));return {'task':None,'waitMs':1}
        lease=str(uuid.uuid4());self.db.execute("UPDATE aux_task SET state='running',lease=?,at=?,attempts=attempts+1 WHERE id=?",(lease,now,task_id));self.db.execute('UPDATE aux_config SET next_slot=? WHERE id=1',(now+5000,))
        return {'task':dict(id=task_id,lease=lease,operation=op,target=target,handle=handle,sourceId=source,rootId=root,cursor=cursor,recipe=config[0]['recipes'].get(op),intervalMs=self.db.execute('SELECT interval_ms FROM aux_op WHERE op=?',(op,)).fetchone()[0])}

    def complete(self,value):
        self._status_cache=None
        task_id=value.get('id');lease=value.get('lease')
        if type(task_id) is not int or not isinstance(lease,str): raise WorkerError('Invalid task receipt.',400)
        row=self.db.execute('SELECT token,op,target,handle,source,root,cursor,state,lease FROM aux_task WHERE id=?',(task_id,)).fetchone()
        if not row or row[8]!=lease: raise WorkerError('Task receipt no longer matches its saved lease.')
        token,op,target,handle,source,root,cursor,state,_=row
        if state!='running': return {'ok':True,'duplicate':True}
        now=int(time.time()*1000);pace=value.get('pacing',{});next_at=pace.get('nextAt',now+10000);interval=pace.get('intervalMs',10000)
        if not stamp(next_at) or not 5000<=interval<=3600000: raise WorkerError('Invalid request pacing.',400)
        quotas=[]
        for q in (pace.get('quotas') or [])[:2]:
            if isinstance(q,dict) and all(stamp(q.get(k)) for k in ('limit','remaining','reset')) and q['remaining']<=q['limit']: quotas.append({**{k:q[k] for k in ('limit','remaining','reset')},**({'scope':q['scope']} if q.get('scope') in ('endpoint','app24h') else {})})
        with self.db:
            self.db.execute('UPDATE aux_op SET next_at=?,interval_ms=?,quota=? WHERE op=?',(next_at,interval,json.dumps(quotas),op))
            failure=value.get('failure')
            if failure=='rate-limited' or any(q.get('scope')=='app24h' and q['remaining']==0 for q in quotas):
                with open(self.worker.root/'shared-x-cooldown.jsonl','a',encoding='utf-8') as shared:
                    shared.write(json.dumps({'until':next_at})+'\n');shared.flush();os.fsync(shared.fileno())
                self.db.execute('UPDATE aux_config SET next_slot=max(next_slot,?) WHERE id=1',(next_at,))
            if failure:
                allowed={'identity-rejected','account-unavailable','rate-limited','server-busy','http-not-found','authentication-rejected','session-viewer-mismatch','access-denied','network-or-timeout','unexpected-response','api-error'}
                failure=failure if failure in allowed else 'unexpected-response'
                if failure in ('rate-limited','server-busy','network-or-timeout'):
                    if failure=='network-or-timeout': self.db.execute('UPDATE aux_op SET next_at=max(next_at,?) WHERE op=?',(now+60000,op))
                    self.db.execute("UPDATE aux_task SET state='pending',reason=? WHERE id=?",(failure,task_id))
                elif failure in ('identity-rejected','account-unavailable'):
                    count=self.db.execute('SELECT failures FROM aux_op WHERE op=?',(op,)).fetchone()[0]+1
                    if count>=3:
                        self.db.execute("UPDATE aux_task SET state='pending',reason=? WHERE id=?",(failure,task_id));self.db.execute("UPDATE aux_op SET paused='consecutive-invalid-responses',failures=? WHERE op=?",(count,op))
                    else:
                        self.db.execute("UPDATE aux_task SET state='review',reason=? WHERE id=?",(failure,task_id));self.db.execute('UPDATE aux_op SET failures=? WHERE op=?',(count,op))
                else:
                    self.db.execute("UPDATE aux_task SET state='pending',reason=? WHERE id=?",(failure,task_id));self.db.execute('UPDATE aux_op SET paused=? WHERE op=?',(failure,op))
                return {'ok':True}
            if op=='Followers':
                profile=value.get('profile')
                if not profile or profile.get('userId')!=target: raise WorkerError('Follower identity mismatch.',400)
                self._profile(profile)
            else:
                posts=value.get('posts');cursors=value.get('cursors')
                if not isinstance(posts,list) or len(posts)>5000 or not isinstance(cursors,list) or len(cursors)>20: raise WorkerError('Invalid discovery page.',400)
                posts=[clean_post(post) for post in posts]
                if op=='UserTweets':
                    for post in posts:
                        if not post['conflicted'] and post['userId']==target: self._task(token,'TweetDetail',post['postId'],post['handle'],source,post['postId'])
                else:
                    if not cursor and not any(post['postId']==target and not post['conflicted'] for post in posts): raise WorkerError('Reply page did not identify its focal post.',400)
                    merged_posts=[]
                    for post in posts:
                        old=self.db.execute('SELECT body FROM aux_relation WHERE token=? AND root=? AND post=?',(token,target,post['postId'])).fetchone()
                        if old:
                            previous=json.loads(old[0]);conflict=previous.get('conflicted') or post.get('conflicted') or previous.get('userId')!=post.get('userId') or previous.get('parent') and post.get('parent') and previous['parent']!=post['parent'] or previous.get('conversationId') and post.get('conversationId') and previous['conversationId']!=post['conversationId']
                            if conflict:
                                self.db.execute('UPDATE aux_author SET excluded=1 WHERE token=? AND root=? AND post=?',(token,target,post['postId']))
                                self.db.execute('DELETE FROM aux_author_source WHERE token=? AND user_id=? AND source=?',(token,previous.get('userId'),source))
                                post={'postId':post['postId'],'conflicted':True}
                            else: post={**post,'parent':post.get('parent') or previous.get('parent'),'conversationId':post.get('conversationId') or previous.get('conversationId')}
                        self.db.execute('INSERT OR REPLACE INTO aux_relation VALUES(?,?,?,?)',(token,target,post['postId'],json.dumps(post)))
                        merged_posts.append(post)
                    relations={post['postId']:post for post in merged_posts}
                    def belongs(post):
                        seen=set()
                        for _ in range(200):
                            if not post or post.get('conflicted'): return False
                            if post['postId']!=target and post.get('conversationId')==target or post.get('parent')==target: return True
                            parent=post.get('parent')
                            if not parent or parent in seen: return False
                            seen.add(parent)
                            if parent not in relations:
                                item=self.db.execute('SELECT body FROM aux_relation WHERE token=? AND root=? AND post=?',(token,target,parent)).fetchone();relations[parent]=json.loads(item[0]) if item else None
                            post=relations[parent]
                        return False
                    for stored in self.db.execute('SELECT body FROM aux_relation WHERE token=? AND root=?',(token,target)):
                        post=json.loads(stored[0])
                        if not post or post['postId']==target or not belongs(post): continue
                        user_id=post['userId'];cfg=self.config()[0];excluded=user_id==cfg['viewer'] or bool(self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(user_id,)).fetchone()) or bool(self.db.execute('SELECT 1 FROM aux_seed WHERE user_id=?',(user_id,)).fetchone());cached=bool(self.db.execute('SELECT 1 FROM aux_cache WHERE user_id=?',(user_id,)).fetchone())
                        self.db.execute('INSERT INTO aux_author VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(token,user_id) DO UPDATE SET handle=excluded.handle,post=excluded.post,root=excluded.root,source=excluded.source,excluded=excluded.excluded',(token,user_id,post['handle'],post['postId'],target,source,now,int(cached),int(excluded)))
                        self.db.execute('INSERT OR IGNORE INTO aux_author_source VALUES(?,?,?)',(token,user_id,source))
                        if not excluded and not self.db.execute('SELECT 1 FROM aux_profiles WHERE user_id=?',(user_id,)).fetchone(): self._task(token,'Followers',user_id,post['handle'])
                for follow in cursors:
                    if not isinstance(follow,str) or len(follow)>4096: raise WorkerError('Invalid discovery cursor.',400)
                    self._task(token,op,target,handle,source,root,follow)
                for profile in (value.get('profiles') or [])[:5000]:
                    if not any(not post.get('conflicted') and post.get('userId')==profile.get('userId') for post in posts): raise WorkerError('Passive count is not bound to a page author.',400)
                    self._profile(profile)
            self.db.execute("UPDATE aux_task SET state='done',reason='' WHERE id=?",(task_id,));self.db.execute("UPDATE aux_op SET failures=0,paused='' WHERE op=?",(op,))
        if op=='TweetDetail': self.write_priorities()
        return {'ok':True}

    def results(self):
        config=self.config()
        if not config: raise WorkerError('No processing setup has been imported.')
        token=config[0]['token'];authors=[]
        for row in self.db.execute('SELECT user_id,handle,post,root,source,found_at FROM aux_author WHERE token=? AND excluded=0',(token,)):
            relation=self.db.execute('SELECT body FROM aux_relation WHERE token=? AND root=? AND post=?',(token,row[3],row[2])).fetchone()
            if relation and not json.loads(relation[0]).get('conflicted'): authors.append(dict(zip(('userId','handle','postId','rootId','sourceId','foundAt'),row)))
        profiles=[dict(userId=row[0],followersCount=row[1],observedAt=row[2]) for row in self.db.execute('SELECT user_id,count,at FROM aux_profiles')]
        eligible={row['userId'] for row in authors};locations=[]
        for row in self.db.execute("SELECT c.user_id,c.handle,c.status,c.label,c.via,c.checked_at,c.accuracy FROM aux_cache c JOIN aux_author a ON a.user_id=c.user_id WHERE a.token=? AND a.excluded=0 AND c.source='pi' AND c.status IN ('known','missing')",(token,)):
            if row[0] in eligible: locations.append(dict(userId=row[0],handle=row[1],status=row[2],label=row[3],connectedVia=row[4],checkedAt=row[5],locationDataVersion=2,**({'locationAccurate':bool(row[6])} if row[6] is not None else {})))
        return dict(schema=1,kind='xflushx-pi-processing-results',token=token,viewer=config[0]['viewer'],authors=authors,profiles=profiles,locations=locations)

    def queue_locations(self):
        self._status_cache=None
        config=self.config()
        if not config: raise WorkerError('Import processing setup first.')
        self.ingest_locations()
        if self.worker.status().get('running'): raise WorkerError('Pause the current location worker before choosing a separate discovery batch. Its queue stays saved.')
        rows=self.db.execute("SELECT a.user_id,a.handle,a.found_at FROM aux_author a LEFT JOIN aux_cache c ON c.user_id=a.user_id LEFT JOIN aux_location_job j ON j.user_id=a.user_id LEFT JOIN aux_lookup_priority p ON p.token=a.token AND p.user_id=a.user_id WHERE a.token=? AND a.excluded=0 AND c.user_id IS NULL AND j.user_id IS NULL ORDER BY CASE WHEN p.user_id IS NOT NULL THEN 1 ELSE 0 END DESC,a.found_at,a.user_id LIMIT 5000",(config[0]['token'],)).fetchall()
        if not rows: raise WorkerError('No new location jobs are needed. Cached accounts and saved batches are reused.')
        now=int(time.time()*1000)
        deadlines=[]
        for name in self.worker._names(): deadlines.append(read_json(self.worker._dir(name)/'progress.json').get('nextAt',0))
        queue=dict(schema=1,kind='xflushx-location-work',batchId=str(uuid.uuid4()),viewer=config[0]['viewer'],createdAt=now,notBefore=max([now]+deadlines),intervalMs=5000,jobs=[dict(userId=row[0],handle=row[1],enqueuedAt=row[2]) for row in rows])
        result=self.worker.upload(queue)
        with self.db:
            for row in rows: self.db.execute('INSERT OR IGNORE INTO aux_location_job VALUES(?,?)',(row[0],result['batch']))
        return {'queued':len(rows),'location':result,'processing':self.status()}

    def accounts(self,selection):
        if not self.config(): raise WorkerError('Import Pi processing setup to view account-level details.')
        clauses=[];args=[];mode=selection.get('mode','countries')
        if mode=='dates':
            start=selection.get('start');end=selection.get('end')
            if not stamp(start) or not stamp(end): raise WorkerError('Invalid date filter.',400)
            clauses.extend(['m.at>=?','m.at<?']);args.extend([start,end])
            if selection.get('verifiedOnly'): clauses.append('m.tool=1')
        else:
            labels=selection.get('labels',[])
            if not isinstance(labels,list) or not 1<=len(labels)<=500 or any(not isinstance(label,str) or len(label)>200 for label in labels): raise WorkerError('Invalid location filter.',400)
            field='region' if mode=='regions' else 'via' if mode=='via' else 'based'
            clauses.append('m.'+field+' IN ('+','.join('?'*len(labels))+')');args.extend(labels)
        where=' WHERE '+' AND '.join(clauses) if clauses else ''
        total=self.db.execute('SELECT count(*) FROM aux_mute m'+where,args).fetchone()[0]
        offset=selection.get('offset',0)
        if type(offset) is not int or not 0<=offset<=1000000: raise WorkerError('Invalid account page.',400)
        query=selection.get('search','')
        if not isinstance(query,str) or len(query)>128: raise WorkerError('Invalid account search.',400)
        if query:
            clauses.append('(m.handle LIKE ? OR m.user_id LIKE ?)');args.extend(['%'+query+'%','%'+query+'%']);where=' WHERE '+' AND '.join(clauses)
            total=self.db.execute('SELECT count(*) FROM aux_mute m'+where,args).fetchone()[0]
        rows=self.db.execute('SELECT m.user_id,m.handle,p.count,m.based,m.via,m.at FROM aux_mute m LEFT JOIN aux_profiles p ON p.user_id=m.user_id'+where+' ORDER BY p.count DESC,m.handle LIMIT 100 OFFSET ?',[*args,offset]).fetchall()
        return {'total':total,'rows':[dict(zip(('userId','handle','followersCount','location','connectedVia','at'),row)) for row in rows]}

    def timing_capture(self,value=None):
        request_file=self.directory/'timing-request.json';report_file=self.directory/'timing-report.json'
        if value is not None:
            if value.get('action')!='start' or type(value.get('seconds',300)) is not int or not 30<=value.get('seconds',300)<=600: raise WorkerError('Choose a timing capture of 30 to 600 seconds.',400)
            if not self._running(): raise WorkerError('Resume Pi processing before starting a timing capture.')
            request=dict(id=str(uuid.uuid4()),seconds=value.get('seconds',300),requestedAt=int(time.time()*1000))
            engine=PiEngine(self)
            if engine.config():
                plan=engine.location_schedule();request['quotaAtStart']={key:plan.get(key) for key in ('remaining','reset','workerResponses','lateRequests','maxLateMs')}
            atomic_json(request_file,request)
            observer=getattr(self,'timing_observer',None)
            if observer: observer.start(request)
            return dict(state='requested',seconds=request['seconds'])
        if not request_file.is_file(): raise WorkerError('Start a timing capture first.',404)
        request=read_json(request_file,1024)
        report=read_json(report_file,1024*1024) if report_file.is_file() else None
        if not report or report.get('captureId')!=request.get('id'): return dict(state='requested',seconds=request.get('seconds',300))
        if report.get('kind')!='xflushx-detailed-timing' or report.get('schema')!=1: raise WorkerError('The timing report could not be validated.')
        engine=PiEngine(self)
        if engine.config(): report={**report,'quotaScheduling':dict(atStart=request.get('quotaAtStart'),atDownload=engine.location_schedule())}
        observer=getattr(self,'timing_observer',None)
        if observer: report={**report,'serverActivity':observer.snapshot(report)}
        return report

    def claim_response(self,request_id,claim):
        # A local HTTP timeout must not abandon a saved lease and claim another job.
        if request_id is not None and (not isinstance(request_id,str) or not re.fullmatch(r'[a-f0-9-]{36}',request_id)): raise WorkerError('Invalid claim request identifier.',400)
        if request_id:
            saved=self.db.execute('SELECT body FROM aux_claim_receipt WHERE request_id=?',(request_id,)).fetchone()
            if saved: return json.loads(saved[0])
        started=time.monotonic()
        try:
            result=claim()
            if request_id and result.get('task'):
                self.db.execute('INSERT INTO aux_claim_receipt VALUES(?,?)',(request_id,json.dumps(result)))
                self.db.execute('DELETE FROM aux_claim_receipt WHERE rowid NOT IN (SELECT rowid FROM aux_claim_receipt ORDER BY rowid DESC LIMIT 64)')
            self.last_claim_ms=int((time.monotonic()-started)*1000)
            if self.db.in_transaction:
                self.db.execute("INSERT INTO aux_cursor VALUES('last-claim-ms',?) ON CONFLICT(name) DO UPDATE SET offset=excluded.offset",(self.last_claim_ms,))
            commit_started=time.monotonic()
            if self.db.in_transaction: self.db.commit()
            self.claim_steps=getattr(self,'claim_steps',{})
            self.claim_steps['commitMs']=round((time.monotonic()-commit_started)*1000,3)
        except Exception:
            self.db.rollback();raise
        return result

    def tick(self):
        now=time.monotonic()
        if now-self.last_tick<2: return
        self.last_tick=now
        self.ingest_locations()


class ProcessingImport:
    """One background SQLite transaction, with small pollable progress checkpoints."""
    def __init__(self, database, processing):
        self.database=str(Path(database).resolve());self.processing=processing
        self.lock=threading.Lock();self.thread=None;self.last_saved=0
        self.file=processing.directory/'import-status.json'
        try: self.current=read_json(self.file)
        except (OSError,ValueError,WorkerError): self.current={'state':'idle'}
        if self.current.get('state')=='running':
            self.current.update(state='interrupted',message='The server restarted during an import. Check cached totals before importing again.')

    def status(self):
        with self.lock: result=dict(self.current)
        if result.get('startedAt'):
            result['elapsedSeconds']=max(0,int(((result.get('finishedAt') or int(time.time()*1000))-result['startedAt'])/1000))
        return result

    def running(self):
        with self.lock: return self.current.get('state')=='running'

    def _set(self, **fields):
        with self.lock:
            previous=self.current.get('stage');self.current.update(fields)
            now=time.monotonic()
            if previous!=self.current.get('stage') or self.current.get('state')!='running' or now-self.last_saved>=.5:
                try: atomic_json(self.file,self.current)
                except OSError: pass  # A progress checkpoint must not abort the database transaction.
                self.last_saved=now

    def start(self,value):
        if not isinstance(value,dict) or value.get('schema')!=1 or value.get('kind')!='xflushx-pi-processing':
            raise WorkerError('Choose a Pi processing setup exported from Chrome.',400)
        cfg=PiEngine(self.processing).config()
        if cfg and ('policy' not in value or value.get('token')!=cfg['owner'] or cfg['active']): raise WorkerError('Use Chrome execution setup to refresh Pi mode. Existing Pi rules, cache and queues are preserved.')
        if self.processing._running(): raise WorkerError('Pause discovery and follower processing before importing setup.')
        with self.lock:
            if self.current.get('state')=='running': raise WorkerError('An import is already running. Its progress is shown below the import button.')
            self.current=dict(id=str(uuid.uuid4()),state='running',stage='validating',processed=0,total=0,startedAt=int(time.time()*1000),message='Validating processing setup')
        self.thread=threading.Thread(target=self._run,args=(value,),daemon=True,name='xflushx-setup-import')
        self.thread.start()
        return self.status()

    def _run(self,value):
        try:
            with closing(sqlite3.connect(self.database,timeout=30)) as db:
                worker=self.processing
                control=ProcessingControl(db,worker.worker,worker.origin,worker.token)
                backup=worker.directory/'before-pi-mode.sqlite'
                if 'policy' in value and not backup.exists():
                    self._set(stage='backup',processed=0,total=0)
                    with closing(sqlite3.connect(str(backup))) as saved: db.backup(saved,pages=128,sleep=.01)
                result=control.setup(value,lambda stage,processed,total:self._set(stage=stage,processed=processed,total=total))
            self._set(state='complete',stage='complete',finishedAt=int(time.time()*1000),result=result,message='Processing setup imported successfully. Your original Chrome data and Pi location batches are preserved.')
        except Exception as error:
            self._set(state='failed',finishedAt=int(time.time()*1000),message=str(error) if isinstance(error,WorkerError) else 'Import failed during validation or a local database operation. Previous committed data and saved location queues are preserved.')


def initialize_engine(db):
    # Additive migrations only. Old location batches, checkpoints and queues remain intact.
    db.executescript('''
    CREATE TABLE IF NOT EXISTS engine_config(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT,viewer TEXT,policy TEXT,revision INTEGER NOT NULL DEFAULT 1,active INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS engine_account(user_id TEXT PRIMARY KEY,handle TEXT NOT NULL,first_seen INTEGER DEFAULT 0,last_seen INTEGER DEFAULT 0,source TEXT DEFAULT '',revision INTEGER DEFAULT 0,evaluated_at INTEGER DEFAULT -1,outcome TEXT DEFAULT 'pending',metadata TEXT DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS engine_work(user_id TEXT PRIMARY KEY,op TEXT,state TEXT DEFAULT 'pending',lease TEXT,at INTEGER DEFAULT 0,dispatched INTEGER DEFAULT 0,reason TEXT DEFAULT '',revision INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS engine_work_claim ON engine_work(state,op,at);
    CREATE INDEX IF NOT EXISTS engine_account_evaluation ON engine_account(revision,evaluated_at);
    CREATE INDEX IF NOT EXISTS aux_cache_checked ON aux_cache(checked_at);
    CREATE TABLE IF NOT EXISTS engine_change(seq INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,user_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_op(op TEXT PRIMARY KEY,next_at INTEGER DEFAULT 0,interval_ms INTEGER DEFAULT 5000,quota TEXT DEFAULT '[]',paused TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS engine_mute_log(user_id TEXT PRIMARY KEY,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_batch(name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS engine_fail(op TEXT PRIMARY KEY,count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS engine_intent(user_id TEXT PRIMARY KEY,reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_completion(user_id TEXT PRIMARY KEY,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_discovery_receipt(token TEXT,user_id TEXT,PRIMARY KEY(token,user_id));
    ''')
    for table,kind in [('aux_cache','location'),('aux_profiles','followers'),('engine_mute_log','mute'),('engine_account','account'),('aux_allow','allow')]:
        for action in ('INSERT','UPDATE'):
            db.execute(f'CREATE TRIGGER IF NOT EXISTS engine_{table}_{action.lower()} AFTER {action} ON {table} BEGIN INSERT INTO engine_change(kind,user_id) VALUES(\'{kind}\',NEW.user_id); END')
    db.execute("CREATE TRIGGER IF NOT EXISTS engine_allow_delete AFTER DELETE ON aux_allow BEGIN INSERT INTO engine_change(kind,user_id) VALUES('allow',OLD.user_id); END")
    for op in ('Location','Mute','Reconcile','Unmute','ReconcileUnmute'): db.execute('INSERT OR IGNORE INTO engine_op(op,interval_ms) VALUES(?,?)',(op,10000 if 'Unmute' in op or op=='Unmute' else 5000))
    db.executescript("""
    CREATE TABLE IF NOT EXISTS engine_schedule_dirty(user_id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS engine_schedule_account_insert AFTER INSERT ON engine_account BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(NEW.user_id); END;
    CREATE TRIGGER IF NOT EXISTS engine_schedule_account_handle AFTER UPDATE OF handle ON engine_account WHEN OLD.handle!=NEW.handle BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(NEW.user_id); END;
    CREATE TRIGGER IF NOT EXISTS engine_schedule_cache_insert AFTER INSERT ON aux_cache BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(NEW.user_id); END;
    CREATE TRIGGER IF NOT EXISTS engine_schedule_cache_status AFTER UPDATE OF status ON aux_cache WHEN OLD.status!=NEW.status BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(NEW.user_id); END;
    CREATE TRIGGER IF NOT EXISTS engine_schedule_cache_delete AFTER DELETE ON aux_cache BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(OLD.user_id); END;
    CREATE TRIGGER IF NOT EXISTS engine_schedule_allow_delete AFTER DELETE ON aux_allow BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(OLD.user_id); END;
    CREATE TRIGGER IF NOT EXISTS engine_schedule_work_delete AFTER DELETE ON engine_work BEGIN INSERT OR IGNORE INTO engine_schedule_dirty VALUES(OLD.user_id); END;
    """)
    if not db.execute("SELECT 1 FROM aux_cursor WHERE name='incremental-scheduling-v1'").fetchone():
        db.execute("INSERT OR IGNORE INTO engine_schedule_dirty SELECT a.user_id FROM engine_account a LEFT JOIN aux_cache c ON c.user_id=a.user_id WHERE (c.user_id IS NULL OR c.status NOT IN ('known','missing')) AND NOT EXISTS(SELECT 1 FROM engine_work w WHERE w.user_id=a.user_id)")
        db.execute("INSERT INTO aux_cursor VALUES('incremental-scheduling-v1',1)")
    db.executescript("""
    CREATE TABLE IF NOT EXISTS engine_evaluate_dirty(user_id TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 1);
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_account_insert AFTER INSERT ON engine_account BEGIN
      INSERT INTO engine_evaluate_dirty(user_id) SELECT NEW.user_id FROM aux_cache c WHERE c.user_id=NEW.user_id AND c.status IN ('known','missing') ON CONFLICT(user_id) DO UPDATE SET version=version+1; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_account_invalid AFTER UPDATE OF revision,evaluated_at ON engine_account BEGIN
      INSERT INTO engine_evaluate_dirty(user_id) SELECT NEW.user_id FROM aux_cache c JOIN engine_config cfg ON cfg.id=1 WHERE c.user_id=NEW.user_id AND c.status IN ('known','missing') AND (NEW.revision!=cfg.revision OR NEW.evaluated_at!=c.checked_at) ON CONFLICT(user_id) DO UPDATE SET version=version+1; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_cache_insert AFTER INSERT ON aux_cache WHEN NEW.status IN ('known','missing') BEGIN
      INSERT INTO engine_evaluate_dirty(user_id) SELECT NEW.user_id FROM engine_account a WHERE a.user_id=NEW.user_id ON CONFLICT(user_id) DO UPDATE SET version=version+1; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_cache_update AFTER UPDATE ON aux_cache WHEN OLD.checked_at IS NOT NEW.checked_at OR OLD.status IS NOT NEW.status OR OLD.label IS NOT NEW.label OR OLD.via IS NOT NEW.via OR OLD.accuracy IS NOT NEW.accuracy BEGIN
      DELETE FROM engine_evaluate_dirty WHERE user_id=NEW.user_id AND NEW.status NOT IN ('known','missing');
      INSERT INTO engine_evaluate_dirty(user_id) SELECT NEW.user_id FROM engine_account a WHERE a.user_id=NEW.user_id AND NEW.status IN ('known','missing') ON CONFLICT(user_id) DO UPDATE SET version=version+1; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_policy AFTER UPDATE OF revision ON engine_config WHEN OLD.revision!=NEW.revision BEGIN
      INSERT INTO engine_evaluate_dirty(user_id) SELECT a.user_id FROM engine_account a JOIN aux_cache c ON c.user_id=a.user_id WHERE c.status IN ('known','missing') ON CONFLICT(user_id) DO UPDATE SET version=version+1; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_allow_delete AFTER DELETE ON aux_allow BEGIN
      INSERT INTO engine_evaluate_dirty(user_id) SELECT OLD.user_id FROM aux_cache c JOIN engine_account a ON a.user_id=c.user_id WHERE c.user_id=OLD.user_id AND c.status IN ('known','missing') ON CONFLICT(user_id) DO UPDATE SET version=version+1; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_cache_delete AFTER DELETE ON aux_cache BEGIN DELETE FROM engine_evaluate_dirty WHERE user_id=OLD.user_id; END;
    CREATE TRIGGER IF NOT EXISTS engine_evaluate_account_delete AFTER DELETE ON engine_account BEGIN DELETE FROM engine_evaluate_dirty WHERE user_id=OLD.user_id; END;
    """)
    if not db.execute("SELECT 1 FROM aux_cursor WHERE name='incremental-evaluation-v1'").fetchone():
        db.execute("INSERT OR IGNORE INTO engine_evaluate_dirty(user_id) SELECT a.user_id FROM engine_account a JOIN aux_cache c ON c.user_id=a.user_id JOIN engine_config cfg ON cfg.id=1 WHERE c.status IN ('known','missing') AND (a.revision!=cfg.revision OR a.evaluated_at!=c.checked_at)")
        db.execute("INSERT INTO aux_cursor VALUES('incremental-evaluation-v1',1)")
    db.execute('CREATE TABLE IF NOT EXISTS engine_location_budget(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)')
    db.commit()


def clean_policy(value):
    if not isinstance(value,dict): raise WorkerError('A complete rule policy is required.',400)
    result={key:value.get(key,default) for key,default in [('enabled',False),('matchConnectedVia',True),('missingLocationAction','allow'),('muteLocationWarning',False),('rules',[]),('locationCustom',[]),('locationAliases',{})]}
    if any(type(result[key]) is not bool for key in ('enabled','matchConnectedVia','muteLocationWarning')) or result['missingLocationAction'] not in ('allow','mute'): raise WorkerError('Invalid mute policy.',400)
    if not isinstance(result['rules'],list) or len(result['rules'])>500: raise WorkerError('Too many rules.',400)
    result['rules']=[dict(label=row['label'],includeCountries=row.get('includeCountries') is True) for row in result['rules'] if isinstance(row,dict) and isinstance(row.get('label'),str) and 0<len(row['label'])<=200]
    if len(result['rules'])!=len(value.get('rules',[])): raise WorkerError('Invalid location rule.',400)
    if not isinstance(result['locationCustom'],list) or len(result['locationCustom'])>1000 or not isinstance(result['locationAliases'],dict) or len(result['locationAliases'])>2000 or len(json.dumps(result))>256*1024: raise WorkerError('Invalid location configuration.',400)
    for row in result['locationCustom']:
        if not isinstance(row,dict) or not all(isinstance(row.get(key),str) and len(row[key])<=200 for key in ('id','label','type')) or row['type'] not in ('region','country') or row.get('parent') is not None and not isinstance(row.get('parent'),str) or not isinstance(row.get('composite',[]),list) or any(not isinstance(item,str) for item in row.get('composite',[])): raise WorkerError('Invalid custom location.',400)
    if any(not isinstance(key,str) or len(key)>200 or not isinstance(item,str) or len(item)>200 for key,item in result['locationAliases'].items()): raise WorkerError('Invalid location alias.',400)
    return result


class PiEngine:
    """Single execution owner; durable work, bounded incremental replication, no credentials."""
    def __init__(self,processing): self.p=processing;self.db=processing.db;self.worker=processing.worker

    def config(self):
        row=self.db.execute('SELECT owner,viewer,policy,revision,active,next_at FROM engine_config WHERE id=1').fetchone()
        return dict(owner=row[0],viewer=row[1],policy=json.loads(row[2]),revision=row[3],active=bool(row[4]),nextAt=row[5]) if row else None

    def install(self,value):
        policy=clean_policy(value['policy']);old=self.config()
        if old:
            if old['active'] or old['viewer']!=value['viewer'] or old['owner']!=value['token']: raise WorkerError('Pause and acquire Pi execution before refreshing this setup.')
            self.db.execute('UPDATE engine_config SET policy=?,revision=revision+1 WHERE id=1',(json.dumps(policy),))
            self.db.execute("DELETE FROM engine_work WHERE state='pending' AND dispatched=0 AND op='Location' AND EXISTS(SELECT 1 FROM aux_cache c WHERE c.user_id=engine_work.user_id AND c.status IN ('known','missing'))")
            for user_id,body in self.db.execute('SELECT user_id,body FROM engine_mute_log').fetchall():
                previous=json.loads(body)
                if previous.get('status')=='muted' and not self.db.execute('SELECT 1 FROM aux_mute WHERE user_id=?',(user_id,)).fetchone():
                    previous.update(status='unmuted',lastSeenUnmutedAt=int(time.time()*1000));self.db.execute('UPDATE engine_mute_log SET body=? WHERE user_id=?',(json.dumps(previous),user_id))
        else: self.db.execute('INSERT INTO engine_config(id,owner,viewer,policy) VALUES(1,?,?,?)',(value['token'],value['viewer'],json.dumps(policy)))
        for record in value['cache']:
            if record['userId']!=value['viewer']: self.enroll(record['userId'],record['handle'])
        for row in value.get('pending',[]):
            if not isinstance(row,dict) or not ident(row.get('userId')) or not HANDLE.fullmatch(row.get('handle','')): raise WorkerError('Invalid pending account.',400)
            self.enroll(row['userId'],row['handle'])
        for row in value.get('encounters',[]):
            if not isinstance(row,dict) or not ident(row.get('userId')) or not stamp(row.get('firstSeen',0)) or not stamp(row.get('lastSeenAt',0)): raise WorkerError('Invalid encounter history.',400)
            first=row.get('firstSeen',0)
            self.db.execute('UPDATE engine_account SET first_seen=CASE WHEN first_seen=0 THEN ? WHEN ?>0 THEN min(first_seen,?) ELSE first_seen END,last_seen=max(last_seen,?) WHERE user_id=?',(first,first,first,row.get('lastSeenAt',0),row['userId']))
        for key,protect in [('restorations',False),('protectionUnmutes',True)]:
            rows=value.get(key,[])
            if not isinstance(rows,list) or len(rows)>100000 or any(not ident(user_id) for user_id in rows): raise WorkerError('Invalid saved unmute queue.',400)
            for user_id in rows:
                if user_id!=value['viewer'] and self.db.execute('SELECT 1 FROM engine_account WHERE user_id=?',(user_id,)).fetchone(): self.queue_unmute(user_id,protect)
        for user_id,handle,at,tool,based,via,region in self.db.execute('SELECT * FROM aux_mute').fetchall():
            if isinstance(handle,str) and HANDLE.fullmatch(handle): self.enroll(user_id,handle)
            self.db.execute('INSERT OR REPLACE INTO engine_mute_log VALUES(?,?)',(user_id,json.dumps(dict(handle=handle,time=at,source='tool' if tool else 'legacy',status='muted',label=based,connectedVia=via))))
        # Bootstrap once; subsequent browser pulls use an indexed sequence cursor.
        if not old:
            self.db.execute("INSERT INTO engine_change(kind,user_id) SELECT 'location',user_id FROM aux_cache")
            self.db.execute("INSERT INTO engine_change(kind,user_id) SELECT 'followers',user_id FROM aux_profiles")
        self.db.execute("INSERT INTO engine_change(kind,user_id) VALUES('policy','')")

    def enroll(self,user_id,handle,at=0,source=''):
        if not ident(user_id) or not isinstance(handle,str) or not HANDLE.fullmatch(handle): raise WorkerError('Invalid encountered identity.',400)
        cfg=self.config()
        if cfg and user_id==cfg['viewer']: return
        self.db.execute('''INSERT INTO engine_account(user_id,handle,first_seen,last_seen,source) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET handle=excluded.handle,first_seen=CASE WHEN engine_account.first_seen=0 THEN excluded.first_seen ELSE engine_account.first_seen END,last_seen=max(engine_account.last_seen,excluded.last_seen),source=CASE WHEN excluded.source='' THEN engine_account.source ELSE excluded.source END WHERE excluded.handle!=engine_account.handle OR excluded.last_seen>engine_account.last_seen''',(user_id,handle.lower(),at,at,source))

    def adopt_batches(self):
        # Called only after every old location process has stopped. Never rewrites its journal.
        self.p.ingest_locations()
        cfg=self.config()
        for name in self.worker._names():
            if self.db.execute('SELECT 1 FROM engine_batch WHERE name=?',(name,)).fetchone(): continue
            directory=self.worker._dir(name);batch=read_json(directory/'batch.json',MAX_QUEUE)
            if batch.get('viewer')!=cfg['viewer']: raise WorkerError('A saved location batch belongs to another X account.')
            terminal={}
            if (directory/'journal.jsonl').exists():
                with open(directory/'journal.jsonl',encoding='utf-8') as journal:
                    for line in journal:
                        if len(line)>4096: raise WorkerError('Invalid location journal.')
                        item=json.loads(line)
                        if item.get('type') in ('result','review'): terminal[item['userId']]=item['type']
            with self.db:
                for row in batch['jobs']:
                    self.enroll(row['userId'],row['handle'])
                    if terminal.get(row['userId'])=='review': self.db.execute("INSERT OR IGNORE INTO engine_work(user_id,op,state,reason) VALUES(?,'Location','review','previous-location-review')",(row['userId'],))
                self.db.execute('INSERT INTO engine_batch VALUES(?)',(name,))
        # Retain quota/cooldown deadlines already learned by the old worker.
        for name in self.worker._names():
            saved=read_json(self.worker._dir(name)/'progress.json')
            self.db.execute("UPDATE engine_op SET next_at=max(next_at,?),interval_ms=max(interval_ms,?) WHERE op='Location'",(saved.get('nextAt',0),saved.get('intervalMs',5000)))

    def owned(self,value):
        cfg=self.config()
        if not cfg or cfg['owner'] not in (value.get('owner'),'released-'+str(value.get('owner'))) or value.get('viewer')!=cfg['viewer']: raise WorkerError('This browser does not match the Pi execution owner.',409)
        return cfg

    def acquire(self,value):
        cfg=self.config();owner=value.get('owner')
        if not cfg or value.get('viewer')!=cfg['viewer'] or not isinstance(owner,str) or not re.fullmatch(r'[A-Za-z0-9-]{16,80}',owner): raise WorkerError('This Pi is not configured for the selected account.')
        if cfg['owner']!=owner:
            if not cfg['owner'].startswith('released-') or cfg['active'] or self.p._running(): raise WorkerError('Another browser owns Pi processing. Return ownership from that browser first.')
            self.db.execute('UPDATE engine_config SET owner=? WHERE id=1',(owner,));self.db.commit()
        return {'ok':True}

    def actions(self,value):
        cfg=self.config();action=value.get('action')
        if not cfg: raise WorkerError('Pi execution is not configured.')
        if action=='allowed-list': return {'rows':[dict(userId=user_id,handle=handle) for user_id,handle in self.db.execute('SELECT e.user_id,a.handle FROM aux_allow e LEFT JOIN engine_account a ON a.user_id=e.user_id ORDER BY a.handle LIMIT 500')]}
        if action in ('restore-preview','restore-start'):
            candidates=[]
            for user_id,metadata in self.db.execute("SELECT a.user_id,a.metadata FROM engine_account a JOIN aux_mute m ON m.user_id=a.user_id WHERE m.tool=1 AND a.revision=? AND NOT EXISTS(SELECT 1 FROM aux_allow e WHERE e.user_id=a.user_id) AND NOT EXISTS(SELECT 1 FROM engine_work w WHERE w.user_id=a.user_id AND (w.state='running' OR w.state='pending' AND w.dispatched>0))",(cfg['revision'],)):
                if json.loads(metadata).get('matches') is False: candidates.append(user_id)
            if action=='restore-preview': return dict(count=len(candidates),revision=cfg['revision'])
            if value.get('revision')!=cfg['revision']: raise WorkerError('Rules changed. Preview restoration again.')
            with self.db:
                for user_id in candidates: self.queue_unmute(user_id,False)
            return dict(queued=len(candidates))
        user_id=value.get('userId')
        if not ident(user_id) or user_id==cfg['viewer'] or action!='remove-allow' and not self.db.execute('SELECT 1 FROM engine_account WHERE user_id=?',(user_id,)).fetchone(): raise WorkerError('Select a recorded account.',400)
        with self.db:
            if action=='allow-unmute': self.queue_unmute(user_id)
            elif action=='remove-allow':
                self.db.execute('DELETE FROM aux_allow WHERE user_id=?',(user_id,));self.db.execute('UPDATE engine_account SET revision=0 WHERE user_id=?',(user_id,))
                self.db.execute("DELETE FROM engine_work WHERE user_id=? AND state='done'",(user_id,))
            else: raise WorkerError('Unsupported account action.',400)
        return {'ok':True}

    def queue_unmute(self,user_id,protect=True):
        row=self.db.execute('SELECT state,dispatched FROM engine_work WHERE user_id=?',(user_id,)).fetchone()
        if row and (row[0]=='running' or row[0]=='pending' and row[1]>0): raise WorkerError('An account action is in flight. Wait for verification before requesting an unmute.')
        if protect: self.db.execute('INSERT OR IGNORE INTO aux_allow VALUES(?)',(user_id,))
        self.db.execute('INSERT OR REPLACE INTO engine_intent VALUES(?,?)',(user_id,'user-unmute' if protect else 'rule-restoration'))
        self.db.execute("INSERT INTO engine_work(user_id,op,reason) VALUES(?,'Unmute',?) ON CONFLICT(user_id) DO UPDATE SET op='Unmute',state='pending',dispatched=0,reason=excluded.reason",(user_id,'user-unmute' if protect else 'rule-restoration'))

    def handoff(self,value):
        cfg=self.owned(value)
        if cfg['active'] or self.p._running() or any(self.worker._running(name) for name in self.worker._names()): raise WorkerError('Wait for Pi processing to finish pausing before returning to Chrome.')
        phase=value.get('phase','tasks');after=value.get('after',0)
        if not stamp(after): raise WorkerError('Invalid handoff cursor.',400)
        token=self.p.config()[0]['token'];result=[]
        if phase=='tasks':
            rows=self.db.execute('SELECT id,op,target,handle,source,cursor,state,at FROM aux_task WHERE token=? AND id>? ORDER BY id LIMIT 200',(token,after)).fetchall()
            result=[dict(offset=row[0],operation=row[1],id=row[2],handle=row[3],sourceId=row[4],cursor=row[5],state=row[6] if row[6] in ('pending','done','review') else 'review',at=row[7]) for row in rows]
        elif phase=='relations':
            rows=self.db.execute('SELECT rowid,root,body FROM aux_relation WHERE token=? AND rowid>? ORDER BY rowid LIMIT 200',(token,after)).fetchall();result=[dict(offset=row[0],rootId=row[1],post=json.loads(row[2])) for row in rows]
        elif phase=='actions':
            rows=self.db.execute("SELECT w.rowid,w.user_id,coalesce(i.reason,w.reason) FROM engine_work w LEFT JOIN engine_intent i ON i.user_id=w.user_id WHERE op='Unmute' AND state='pending' AND dispatched=0 AND w.rowid>? ORDER BY w.rowid LIMIT 200",(after,)).fetchall();result=[dict(offset=row[0],userId=row[1],reason=row[2]) for row in rows]
        elif phase=='authors':
            rows=self.db.execute('SELECT rowid,user_id,post,root,source,found_at,was_cached FROM aux_author WHERE token=? AND rowid>? ORDER BY rowid LIMIT 200',(token,after)).fetchall();result=[dict(offset=row[0],userId=row[1],postId=row[2],rootId=row[3],sourceId=row[4],foundAt=row[5],wasCached=bool(row[6])) for row in rows]
        else: raise WorkerError('Invalid handoff phase.',400)
        return dict(rows=result,after=result[-1]['offset'] if result else after,more=len(result)==200,discoveryEnabled=self.p.config()[2],followersEnabled=self.p.config()[3],recipes=self.p.config()[0]['recipes'],operations=self.status()['operations'],auxiliaryOperations=self.p.status()['operations'],nextAt=max(cfg['nextAt'],self.p.config()[4]))

    def status(self):
        cfg=self.config()
        if not cfg: return {'configured':False,'protocol':1}
        work={}
        for op,state,count in self.db.execute('SELECT op,state,count(*) FROM engine_work GROUP BY op,state'): work.setdefault(op,{})[state]=count
        locations=work.setdefault('Location',{})
        locations['pending']=self.db.execute("SELECT count(*) FROM engine_account a LEFT JOIN aux_cache c ON c.user_id=a.user_id LEFT JOIN engine_work w ON w.user_id=a.user_id WHERE (c.user_id IS NULL OR c.status NOT IN ('known','missing')) AND (w.user_id IS NULL OR w.op='Location' AND w.state='pending') AND a.user_id!=? AND NOT EXISTS(SELECT 1 FROM aux_allow e WHERE e.user_id=a.user_id)",(cfg['viewer'],)).fetchone()[0]
        return dict(configured=True,protocol=1,viewer=cfg['viewer'],active=cfg['active'],policy=cfg['policy'],revision=cfg['revision'],work=work,accounts=self.db.execute('SELECT count(*) FROM engine_account').fetchone()[0],muted=self.db.execute('SELECT count(*) FROM aux_mute').fetchone()[0],operations={op:dict(nextAt=at,intervalSeconds=interval/1000,quota=json.loads(quota),pauseReason=paused) for op,at,interval,quota,paused in self.db.execute('SELECT * FROM engine_op')})

    def command(self,value):
        cfg=self.owned(value);action=value.get('action')
        if action in ('pause','stop','release'):
            self.db.execute("INSERT OR IGNORE INTO engine_account(user_id,handle,first_seen,last_seen,source) SELECT user_id,handle,found_at,found_at,'reply-discovery' FROM aux_author WHERE excluded=0")
            self.db.execute('UPDATE engine_config SET active=0 WHERE id=1');self.db.commit()
            self.p.command({'action':'pause'})
            if action=='release':
                if self.p._running() or any(self.worker._running(name) for name in self.worker._names()): raise WorkerError('Waiting for in-flight requests to finish. Retry Return to Chrome in a few seconds.')
                if self.db.execute("SELECT 1 FROM engine_work WHERE dispatched>0 AND state IN ('pending','running') LIMIT 1").fetchone(): raise WorkerError('A mute request needs read-only reconciliation. Resume Pi processing to verify it before returning to Chrome.')
                if not cfg['owner'].startswith('released-'): self.db.execute('UPDATE engine_config SET owner=? WHERE id=1',('released-'+cfg['owner'],));self.db.commit()
            return self.status()
        if action not in ('start','resume'): raise WorkerError('Invalid engine action.',400)
        if cfg['owner'].startswith('released-'): raise WorkerError('Chrome owns processing. Connect from Chrome execution setup to return ownership to the Pi.')
        if cfg['active'] and self.p._running(): return self.status()
        for name in self.worker._names():
            if self.worker._running(name):
                atomic_json(self.worker._dir(name)/'stop-request.json',{'stop':True})
                raise WorkerError('The old location worker is pausing safely. Retry Start Pi processing in a few seconds.')
        if self.p._running() and not cfg['active']: raise WorkerError('The processing worker is still stopping. Retry in a few seconds.')
        self.adopt_batches()
        # A dispatched mutation always becomes a read-only reconciliation, never another blind POST.
        self.db.execute("UPDATE engine_work SET op=CASE WHEN dispatched>0 THEN CASE WHEN op IN ('Unmute','ReconcileUnmute') THEN 'ReconcileUnmute' ELSE 'Reconcile' END ELSE op END,state='pending',reason='interrupted-reconcile' WHERE state='running'")
        self.db.execute("UPDATE engine_op SET paused=''")
        self.db.execute('UPDATE engine_config SET active=1 WHERE id=1');self.db.commit()
        self.p.command({'action':'resume'})
        return self.status()

    def policy(self,value):
        cfg=self.config()
        if not cfg: raise WorkerError('Connect Chrome in Pi mode first.')
        policy=clean_policy(value.get('policy'))
        if value.get('revision')!=cfg['revision']: raise WorkerError('Rules changed in another tab. Refresh before saving.')
        with self.db:
            self.db.execute('UPDATE engine_config SET policy=?,revision=revision+1 WHERE id=1',(json.dumps(policy),))
            self.db.execute("INSERT INTO engine_change(kind,user_id) VALUES('policy','')")
            self.db.execute("DELETE FROM engine_work WHERE state='pending' AND dispatched=0 AND op='Mute'")
        return self.status()

    def exchange(self,value):
        cfg=self.owned(value);rows=value.get('accounts',[]);cursor=value.get('cursor',0)
        if not isinstance(rows,list) or len(rows)>100 or not stamp(cursor): raise WorkerError('Invalid synchronization page.',400)
        now=int(time.time()*1000)
        # Validate the whole page before committing any acknowledgement.
        for row in rows:
            if not isinstance(row,dict) or not ident(row.get('userId')) or not isinstance(row.get('handle'),str) or not HANDLE.fullmatch(row['handle']) or not stamp(row.get('at',0)) or row.get('at',0)>now+300000 or row.get('source','') not in ('post-profile-link','profile-link','profile-heading','account-card','browse-discovery','quote-author','legacy-unspecified'): raise WorkerError('Invalid detected account.',400)
        with self.db:
            for row in rows: self.enroll(row['userId'],row['handle'],row.get('at',0),row.get('source',''))
            public=value.get('recipes',{})
            if not isinstance(public,dict): raise WorkerError('Invalid public request templates.',400)
            setup=self.p.config()[0];changed=False
            for operation in ('UserTweets','TweetDetail'):
                candidate=recipe(public.get(operation),operation)
                if candidate and candidate!=setup['recipes'].get(operation):
                    setup['recipes'][operation]=candidate;changed=True
                    self.db.execute("UPDATE aux_op SET paused='' WHERE op=? AND paused='http-not-found'",(operation,))
            if changed: self.db.execute('UPDATE aux_config SET body=? WHERE id=1',(json.dumps(setup),))
        changes=self.db.execute('SELECT seq,kind,user_id FROM engine_change WHERE seq>? ORDER BY seq LIMIT 200',(cursor,)).fetchall();updates=[]
        for seq,kind,user_id in changes:
            item=None
            if kind=='location':
                row=self.db.execute('SELECT user_id,handle,status,label,via,checked_at,accuracy FROM aux_cache WHERE user_id=?',(user_id,)).fetchone()
                if row: item=dict(zip(('userId','handle','status','label','connectedVia','checkedAt','locationAccurate'),row));item['locationDataVersion']=2;item['locationAccurate']=bool(item['locationAccurate']) if item['locationAccurate'] is not None else None
            elif kind=='followers':
                row=self.db.execute('SELECT user_id,count,at FROM aux_profiles WHERE user_id=?',(user_id,)).fetchone()
                if row: item=dict(zip(('userId','followersCount','observedAt'),row))
            elif kind=='mute':
                row=self.db.execute('SELECT body FROM engine_mute_log WHERE user_id=?',(user_id,)).fetchone()
                if row: item={'userId':user_id,**json.loads(row[0])}
            elif kind=='account':
                row=self.db.execute('SELECT handle,first_seen,last_seen,source,outcome FROM engine_account WHERE user_id=?',(user_id,)).fetchone()
                if row:
                    reason=self.db.execute('SELECT reason FROM engine_work WHERE user_id=?',(user_id,)).fetchone()
                    item=dict(userId=user_id,handle=row[0],firstSeen=row[1],lastSeenAt=row[2],source=row[3],outcome=row[4],reason=reason[0] if reason else '')
            elif kind=='policy': item=cfg['policy']
            elif kind=='allow': item=dict(userId=user_id,allowed=bool(self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(user_id,)).fetchone()))
            if item is not None: updates.append(dict(seq=seq,kind=kind,value=item))
        return dict(accepted=[row['userId'] for row in rows],updates=updates,cursor=changes[-1][0] if changes else cursor,more=len(changes)==200,active=cfg['active'],revision=cfg['revision'])

    def location_schedule(self,now=None):
        now=int(time.time()*1000) if now is None else now
        row=self.db.execute('SELECT body FROM engine_location_budget WHERE id=1').fetchone();saved=json.loads(row[0]) if row else {}
        gate,interval,raw,paused=self.db.execute("SELECT next_at,interval_ms,quota,paused FROM engine_op WHERE op='Location'").fetchone()
        quotas=json.loads(raw);endpoint=next((q for q in quotas if q.get('scope','endpoint')=='endpoint'),None)
        plan=saved if saved and saved.get('reset',0)>now else None
        if plan is None and endpoint and endpoint['reset']>now:
            plan=dict(limit=endpoint['limit'],remaining=endpoint['remaining'],reset=endpoint['reset'],nextDue=now,targetIntervalMs=interval,workerResponses=0,lateRequests=0,maxLateMs=0)
        refresh=bool(saved and saved.get('reset',0)<=now)
        blocked=bool(paused or gate>now or any(q.get('remaining')==0 and q.get('reset',0)>now for q in quotas))
        due=not blocked and (bool(plan and plan['remaining']>0 and now>=plan['nextDue']) or refresh)
        return dict(enabled=bool(plan or saved),due=due,blocked=blocked,minimumIntervalMs=interval,history=saved.get('history',[]),**({key:value for key,value in plan.items() if key!='history'} if plan else dict(reset=saved.get('reset'),remaining=saved.get('remaining'),nextDue=now if refresh else None)))

    def record_location_budget(self,quotas,claimed_at,now):
        q=next((q for q in quotas if q.get('scope','endpoint')=='endpoint'),None)
        if not q: return
        previous=self.db.execute('SELECT body FROM engine_location_budget WHERE id=1').fetchone();old=json.loads(previous[0]) if previous else {}
        history=old.get('history',[])
        same=old.get('reset')==q['reset'] and old.get('limit')==q['limit']
        if old and not same:
            history=(history+[{key:old.get(key) for key in ('limit','reset','remaining','workerResponses','lateRequests','maxLateMs')}])[-8:]
        late=max(0,claimed_at-old.get('nextDue',claimed_at)) if same else 0
        interval=self.db.execute("SELECT interval_ms FROM engine_op WHERE op='Location'").fetchone()[0]
        target=max(interval,int(max(0,q['reset']-now-5000)/max(1,q['remaining'])))
        plan=dict(limit=q['limit'],remaining=q['remaining'],reset=q['reset'],observedAt=now,nextDue=now+target if q['remaining'] else q['reset']+5000,targetIntervalMs=target,workerResponses=(old.get('workerResponses',0) if same else 0)+1,lateRequests=(old.get('lateRequests',0) if same else 0)+int(late>1000),maxLateMs=max(old.get('maxLateMs',0) if same else 0,late),history=history)
        self.db.execute('INSERT INTO engine_location_budget VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',(json.dumps(plan),))

    def claim(self,commit=True,location_only=False):
        if commit:
            with self.db: return self._claim(location_only)
        return self._claim(location_only)

    def _claim(self,location_only=False):
        checkpoint=time.monotonic();self.p.claim_steps={}
        def mark(name):
            nonlocal checkpoint
            current=time.monotonic();self.p.claim_steps[name]=round((current-checkpoint)*1000,3);checkpoint=current
        cfg=self.config();now=int(time.time()*1000)
        if not cfg or not cfg['active']: return None
        budget=self.location_schedule(now)
        if location_only and not budget['due']: return None
        self.enroll_authors();mark('enrollMs')
        # enroll_authors above uses durable receipts; do not reinsert the entire
        # discovery history on every scheduler poll.
        if self.db.execute('SELECT 1 FROM engine_schedule_dirty LIMIT 1').fetchone():
            self.db.execute("INSERT OR IGNORE INTO engine_work(user_id,op) SELECT a.user_id,'Location' FROM (SELECT user_id FROM engine_schedule_dirty ORDER BY user_id LIMIT 1000) d JOIN engine_account a ON a.user_id=d.user_id LEFT JOIN aux_cache c ON c.user_id=a.user_id WHERE (c.user_id IS NULL OR c.status NOT IN ('known','missing')) AND a.user_id!=? AND NOT EXISTS(SELECT 1 FROM engine_work w WHERE w.user_id=a.user_id) AND NOT EXISTS(SELECT 1 FROM aux_allow e WHERE e.user_id=a.user_id)",(cfg['viewer'],))
            self.db.execute('DELETE FROM engine_schedule_dirty WHERE user_id IN (SELECT user_id FROM engine_schedule_dirty ORDER BY user_id LIMIT 1000)')
        saved_turn=self.db.execute("SELECT offset FROM aux_cursor WHERE name='engine-scheduler'").fetchone()
        turn=getattr(self.p,'scheduler_turn',saved_turn[0] if saved_turn else 0)
        self.p.scheduler_turn=turn+1
        mark('scheduleMs')
        # Local rule evaluation is batched and consumes no X request slots.
        rows=self.db.execute("""SELECT a.user_id,a.handle,c.status,c.label,c.via,c.checked_at,c.accuracy,d.version FROM engine_evaluate_dirty d CROSS JOIN engine_account a CROSS JOIN aux_cache c WHERE a.user_id=d.user_id AND c.user_id=d.user_id AND c.status IN ('known','missing') AND NOT EXISTS(SELECT 1 FROM engine_work w WHERE w.user_id=d.user_id AND w.state='running') LIMIT 100""").fetchall()
        mark('ruleSelectMs')
        if rows and not location_only and not budget['due'] and (turn%2==0 or max(cfg['nextAt'],self.p.config()[4])>now):
            self.db.execute("INSERT INTO aux_cursor VALUES('engine-scheduler',?) ON CONFLICT(name) DO UPDATE SET offset=excluded.offset",(self.p.scheduler_turn,))
            return dict(engine=True,operation='Evaluate',revision=cfg['revision'],policy=cfg['policy'],viewer=cfg['viewer'],rows=[dict(userId=row[0],handle=row[1],status=row[2],label=row[3],connectedVia=row[4],checkedAt=row[5],locationAccurate=bool(row[6]) if row[6] is not None else None,evaluationVersion=row[7]) for row in rows])
        if max(cfg['nextAt'],self.p.config()[4])>now: return None
        shared=self.worker.root/'shared-x-cooldown.jsonl'
        if shared.exists():
            if shared.stat().st_size>1024*1024: raise WorkerError('Shared cooldown journal needs maintenance.')
            with open(shared,encoding='utf-8') as file:
                if max([0]+[json.loads(line).get('until',0) for line in file if line.strip()])>now: return None
        mark('gateMs')
        last=self.db.execute("SELECT offset FROM aux_cursor WHERE name='engine-last-location'").fetchone()
        prefer_location=budget['due'] or bool(last and not last[0])
        row=self.db.execute("SELECT w.user_id,w.op,a.handle,w.dispatched FROM engine_work w JOIN engine_account a ON a.user_id=w.user_id JOIN engine_op o ON o.op=w.op WHERE w.state='pending' AND o.next_at<=? AND o.paused='' AND (?=0 OR w.op='Location') AND (w.op!='Location' OR ?=0) ORDER BY CASE WHEN w.op IN ('Reconcile','ReconcileUnmute') THEN 0 WHEN (w.op='Location')=? THEN 1 ELSE 2 END,CASE WHEN w.user_id IN (SELECT user_id FROM aux_lookup_priority) THEN 0 ELSE 1 END,w.at,w.user_id LIMIT 1",(now,int(location_only),int(budget['blocked']),int(prefer_location))).fetchone()
        mark('prioritySelectMs')
        if not row: return None
        user_id,op,handle,dispatched=row
        intent=self.db.execute('SELECT reason FROM engine_intent WHERE user_id=?',(user_id,)).fetchone()
        if op=='Unmute' and intent and intent[0]=='rule-restoration':
            account=self.db.execute('SELECT revision,metadata FROM engine_account WHERE user_id=?',(user_id,)).fetchone()
            if account[0]==cfg['revision'] and json.loads(account[1]).get('matches') is not False:
                self.db.execute("UPDATE engine_work SET state='done',reason='rules-changed' WHERE user_id=?",(user_id,));return None
        if user_id==cfg['viewer'] or op not in ('Unmute','ReconcileUnmute') and self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(user_id,)).fetchone() or op=='Mute' and (not cfg['policy']['enabled'] or self.db.execute('SELECT 1 FROM aux_mute WHERE user_id=?',(user_id,)).fetchone()):
            self.db.execute("UPDATE engine_work SET state='done',reason='protected-or-already-muted' WHERE user_id=?",(user_id,));return None
        self.db.execute("INSERT INTO aux_cursor VALUES('engine-last-location',?) ON CONFLICT(name) DO UPDATE SET offset=excluded.offset",(int(op=='Location'),))
        self.db.execute("INSERT INTO aux_cursor VALUES('engine-scheduler',?) ON CONFLICT(name) DO UPDATE SET offset=excluded.offset",(self.p.scheduler_turn,))
        lease=str(uuid.uuid4())
        self.db.execute("UPDATE engine_work SET state='running',lease=?,at=?,revision=? WHERE user_id=?",(lease,now,cfg['revision'],user_id));self.db.execute('UPDATE engine_config SET next_at=? WHERE id=1',(now+5000,));self.db.execute('UPDATE aux_config SET next_slot=max(next_slot,?) WHERE id=1',(now+5000,))
        mark('leaseMs')
        return dict(engine=True,operation=op,target=user_id,handle=handle,viewer=cfg['viewer'],lease=lease,dispatched=dispatched,profileRecipe=self.p.config()[0]['recipes'].get('Followers'),intervalMs=self.db.execute('SELECT interval_ms FROM engine_op WHERE op=?',(op,)).fetchone()[0])

    def enroll_authors(self):
        token=self.p.config()[0]['token']
        rows=self.db.execute('SELECT a.user_id,a.handle,a.found_at FROM aux_author a WHERE a.token=? AND a.excluded=0 AND NOT EXISTS(SELECT 1 FROM engine_discovery_receipt r WHERE r.token=a.token AND r.user_id=a.user_id) LIMIT 200',(token,)).fetchall()
        if not rows: return
        for user_id,handle,at in rows:
            self.enroll(user_id,handle,at,'reply-discovery')
            self.db.execute('INSERT OR IGNORE INTO engine_discovery_receipt VALUES(?,?)',(token,user_id))

    def dispatch(self,value):
        cfg=self.config();row=self.db.execute('SELECT state,lease,revision,dispatched,op,reason FROM engine_work WHERE user_id=?',(value.get('target'),)).fetchone()
        intent=self.db.execute('SELECT reason FROM engine_intent WHERE user_id=?',(value.get('target'),)).fetchone()
        unmute=bool(row and row[4]=='Unmute');restoring=bool(unmute and (intent[0] if intent else row[5])=='rule-restoration');allowed=bool(self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(value.get('target'),)).fetchone())
        current=self.db.execute('SELECT revision,metadata FROM engine_account WHERE user_id=?',(value.get('target'),)).fetchone()
        if not cfg or not cfg['active'] or not unmute and not cfg['policy']['enabled'] or value.get('viewer')!=cfg['viewer'] or not row or row[0]!='running' or row[1]!=value.get('lease') or (not unmute or restoring) and row[2]!=cfg['revision'] or row[3] or value.get('target')==cfg['viewer'] or not restoring and allowed!=unmute or restoring and (not current or current[0]!=cfg['revision'] or json.loads(current[1]).get('matches') is not False): raise WorkerError('Action dispatch cancelled because ownership, rules or an exception changed.')
        if not unmute:
            facts=self.db.execute('SELECT a.revision,a.evaluated_at,a.metadata,c.checked_at FROM engine_account a JOIN aux_cache c ON c.user_id=a.user_id WHERE a.user_id=?',(value.get('target'),)).fetchone()
            dirty=self.db.execute('SELECT 1 FROM engine_evaluate_dirty WHERE user_id=?',(value.get('target'),)).fetchone()
            if not facts or dirty or facts[0]!=cfg['revision'] or facts[1]!=facts[3] or json.loads(facts[2]).get('matches') is not True: raise WorkerError('Mute cancelled: cached facts or rule evaluation need rechecking.')
        at=int(time.time()*1000);self.db.execute('UPDATE engine_work SET dispatched=? WHERE user_id=?',(at,value['target']));self.db.commit();return {'dispatchedAt':at}

    def complete(self,value):
        cfg=self.config();now=int(time.time()*1000)
        if not cfg: raise WorkerError('Pi execution is not configured.')
        if value.get('operation')=='Evaluate':
            if value.get('revision')!=cfg['revision']: return {'ok':True,'stale':True}
            results=value.get('results',[])
            if not isinstance(results,list) or len(results)>100: raise WorkerError('Invalid evaluation page.',400)
            with self.db:
                for row in results:
                    if not ident(row.get('userId')) or type(row.get('match')) is not bool or not stamp(row.get('checkedAt')) or not isinstance(row.get('metadata'),dict) or len(json.dumps(row['metadata']))>4096: raise WorkerError('Invalid rule evaluation.',400)
                    user_id=row['userId'];old=self.db.execute('SELECT checked_at FROM aux_cache WHERE user_id=?',(user_id,)).fetchone()
                    if not old or old[0]!=row['checkedAt']: continue
                    current=self.db.execute('SELECT version FROM engine_evaluate_dirty WHERE user_id=?',(user_id,)).fetchone()
                    if row.get('evaluationVersion') is not None and (not current or current[0]!=row['evaluationVersion']): continue
                    protected=user_id==cfg['viewer'] or self.db.execute('SELECT 1 FROM aux_allow WHERE user_id=?',(user_id,)).fetchone();muted=self.db.execute('SELECT 1 FROM aux_mute WHERE user_id=?',(user_id,)).fetchone()
                    outcome='muted' if muted else 'allowed' if protected or not row['match'] or not cfg['policy']['enabled'] else 'waiting-mute'
                    metadata={**row['metadata'],'matches':row['match']}
                    self.db.execute('UPDATE engine_account SET revision=?,evaluated_at=?,outcome=?,metadata=? WHERE user_id=?',(cfg['revision'],row['checkedAt'],outcome,json.dumps(metadata),user_id))
                    self.db.execute('DELETE FROM engine_evaluate_dirty WHERE user_id=?',(user_id,))
                    if muted:
                        labels=[metadata.get(key,{}).get('label','Location unavailable') for key in ('based','via','region')]
                        self.db.execute('UPDATE aux_mute SET based=?,via=?,region=? WHERE user_id=?',(*labels,user_id))
                    if outcome in ('muted','allowed'): self.db.execute('INSERT INTO engine_completion VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET at=max(at,excluded.at)',(user_id,row['checkedAt']))
                    if outcome=='waiting-mute': self.db.execute("INSERT INTO engine_work(user_id,op,revision) VALUES(?,'Mute',?) ON CONFLICT(user_id) DO UPDATE SET op='Mute',state='pending',revision=excluded.revision WHERE engine_work.state!='running' AND engine_work.dispatched=0 AND engine_work.state!='review'",(user_id,cfg['revision']))
                    elif not muted: self.db.execute("DELETE FROM engine_work WHERE user_id=? AND state='pending' AND dispatched=0 AND op='Mute'",(user_id,))
            return {'ok':True}
        target=value.get('target');lease=value.get('lease');row=self.db.execute('SELECT op,state,lease,dispatched,at FROM engine_work WHERE user_id=?',(target,)).fetchone()
        if not row or row[2]!=lease: raise WorkerError('Engine receipt does not match its saved lease.')
        if row[1]!='running': return {'ok':True,'duplicate':True}
        op,_,_,dispatched,claimed_at=row;pace=value.get('pacing',{});next_at=pace.get('nextAt',now+5000);interval=pace.get('intervalMs',5000)
        if not stamp(next_at) or type(interval) is not int or not 5000<=interval<=3600000: raise WorkerError('Invalid request pacing.',400)
        quotas=pace.get('quotas',[])
        if not isinstance(quotas,list) or len(quotas)>2 or any(not isinstance(q,dict) or not all(stamp(q.get(k)) for k in ('limit','remaining','reset')) for q in quotas): raise WorkerError('Invalid quota.',400)
        with self.db:
            self.db.execute('UPDATE engine_op SET next_at=?,interval_ms=?,quota=? WHERE op=?',(next_at,interval,json.dumps(quotas),op))
            if op=='Location': self.record_location_budget(quotas,claimed_at,now)
            self.db.execute('UPDATE engine_config SET next_at=max(next_at,?) WHERE id=1',(now+5000,))
            self.db.execute('UPDATE aux_config SET next_slot=max(next_slot,?) WHERE id=1',(now+5000,))
            exhausted=[q['reset']+5000 for q in quotas if q.get('scope')=='app24h' and q.get('remaining')==0 and q.get('reset',0)>now]
            if exhausted:
                until=max(exhausted)
                self.db.execute('UPDATE engine_config SET next_at=max(next_at,?) WHERE id=1',(until,));self.db.execute('UPDATE aux_config SET next_slot=max(next_slot,?) WHERE id=1',(until,))
                with open(self.worker.root/'shared-x-cooldown.jsonl','a',encoding='utf-8') as file: file.write(json.dumps({'until':until})+'\n');file.flush();os.fsync(file.fileno())
            failure=value.get('failure')
            if failure:
                reason=failure if failure in ('rate-limited','server-busy','identity-rejected','account-unavailable','authentication-rejected','session-viewer-mismatch','http-not-found','access-denied','network-or-timeout','unexpected-response','dispatch-cancelled') else 'unexpected-response'
                if dispatched:
                    self.db.execute("UPDATE engine_work SET op=?,state='pending',reason=? WHERE user_id=?",('ReconcileUnmute' if op in ('Unmute','ReconcileUnmute') else 'Reconcile',reason,target))
                else:
                    retry=reason not in ('identity-rejected','account-unavailable')
                    self.db.execute('UPDATE engine_work SET state=?,reason=? WHERE user_id=?',('pending' if retry else 'review',reason,target))
                    if not retry: self.db.execute("UPDATE engine_account SET outcome='review' WHERE user_id=?",(target,))
                if reason in ('rate-limited','server-busy'):
                    self.db.execute('UPDATE engine_config SET next_at=max(next_at,?) WHERE id=1',(next_at,))
                    with open(self.worker.root/'shared-x-cooldown.jsonl','a',encoding='utf-8') as file: file.write(json.dumps({'until':next_at})+'\n');file.flush();os.fsync(file.fileno())
                if reason in ('authentication-rejected','session-viewer-mismatch','access-denied','http-not-found'):
                    self.db.execute('UPDATE engine_op SET paused=? WHERE op=?',(reason,op))
                if reason=='unexpected-response': self.db.execute('UPDATE engine_op SET paused=? WHERE op=?',(reason,op))
                if reason=='network-or-timeout': self.db.execute('UPDATE engine_op SET next_at=max(next_at,?) WHERE op=?',(now+60000,op))
                if reason in ('identity-rejected','account-unavailable'):
                    self.db.execute('INSERT INTO engine_fail VALUES(?,1) ON CONFLICT(op) DO UPDATE SET count=count+1',(op,))
                    if self.db.execute('SELECT count FROM engine_fail WHERE op=?',(op,)).fetchone()[0]>=3: self.db.execute("UPDATE engine_op SET paused='consecutive-unavailable-responses' WHERE op=?",(op,))
                return {'ok':True}
            if op=='Location':
                record=value.get('record')
                if not record or record.get('userId')!=target: raise WorkerError('Location identity mismatch.',400)
                self.p._cache(record,'pi')
                if not self.db.execute('SELECT 1 FROM aux_profiles WHERE user_id=?',(target,)).fetchone(): self.p._task(self.p.config()[0]['token'],'Followers',target,record['handle'])
            elif op in ('Mute','Reconcile','Unmute','ReconcileUnmute'):
                result=value.get('mute')
                if not isinstance(result,dict) or type(result.get('muted')) is not bool: raise WorkerError('Missing verified mute state.',400)
                account=self.db.execute('SELECT handle,metadata FROM engine_account WHERE user_id=?',(target,)).fetchone();meta=json.loads(account[1])
                if op in ('Unmute','ReconcileUnmute') and result['muted'] is False:
                    old=self.db.execute('SELECT body FROM engine_mute_log WHERE user_id=?',(target,)).fetchone();log=json.loads(old[0]) if old else dict(handle=account[0],source='legacy',time=0)
                    log.update(status='unmuted',lastSeenUnmutedAt=now,confirmedAt=now)
                    self.db.execute('INSERT OR REPLACE INTO engine_mute_log VALUES(?,?)',(target,json.dumps(log)))
                    self.db.execute('DELETE FROM aux_mute WHERE user_id=?',(target,));self.db.execute('DELETE FROM aux_seed WHERE user_id=?',(target,));self.db.execute('DELETE FROM aux_source_priority WHERE user_id=?',(target,));self.db.execute("UPDATE engine_account SET outcome='allowed' WHERE user_id=?",(target,))
                    self.db.execute('INSERT INTO engine_completion VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET at=excluded.at',(target,now))
                elif op in ('Unmute','ReconcileUnmute'):
                    self.db.execute("UPDATE engine_work SET op='Unmute',state='pending',dispatched=0,reason='verified-still-muted' WHERE user_id=?",(target,));return {'ok':True}
                elif result['muted']:
                    tool=bool(dispatched);at=dispatched if tool else 0;old=self.db.execute('SELECT body FROM engine_mute_log WHERE user_id=?',(target,)).fetchone()
                    if old:
                        previous=json.loads(old[0]);at=previous.get('time',0) if previous.get('status')=='muted' else at;tool=previous.get('source')=='tool' if previous.get('status')=='muted' else tool
                    log=dict(handle=account[0],status='muted',source='tool' if tool else 'legacy',time=at,confirmedAt=now,verification='pi-follow-up-state',label=meta.get('based',{}).get('label',''),connectedVia=meta.get('via',{}).get('label',''))
                    self.db.execute('INSERT OR REPLACE INTO engine_mute_log VALUES(?,?)',(target,json.dumps(log)))
                    labels=[meta.get(key,{}).get('label','Location unavailable') for key in ('based','via','region')]
                    self.db.execute('INSERT OR REPLACE INTO aux_mute VALUES(?,?,?,?,?,?,?)',(target,account[0],at,int(tool),*labels));self.db.execute('INSERT OR IGNORE INTO aux_seed VALUES(?,?,?,?,?,?,?)',(target,account[0],at,int(tool),*labels))
                    self.db.execute('INSERT OR REPLACE INTO aux_source_priority VALUES(?,?)',(target,int(bool(meta.get('matchedRule')))))
                    self.p._task(self.p.config()[0]['token'],'UserTweets',target,account[0],target)
                    self.db.execute("UPDATE engine_account SET outcome='muted' WHERE user_id=?",(target,))
                    self.db.execute('INSERT INTO engine_completion VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET at=excluded.at',(target,now))
                else:
                    # The read-only reconciliation proved it is not muted. A future action
                    # must recheck current rules, exceptions and profile state before POST.
                    self.db.execute("UPDATE engine_work SET op='Mute',state='pending',dispatched=0,reason='verified-not-muted' WHERE user_id=?",(target,));return {'ok':True}
            self.db.execute("UPDATE engine_work SET state='done',reason='' WHERE user_id=?",(target,))
            self.db.execute('DELETE FROM engine_fail WHERE op=?',(op,))
        return {'ok':True}

    def worker_status(self):
        cfg=self.config();now=int(time.time()*1000);total=self.db.execute('SELECT count(*) FROM engine_account').fetchone()[0]
        completed=self.db.execute("SELECT count(*) FROM engine_account a JOIN aux_cache c ON c.user_id=a.user_id WHERE c.status IN ('known','missing')").fetchone()[0]
        review=self.db.execute("SELECT count(*) FROM engine_work WHERE op='Location' AND state='review'").fetchone()[0]
        at,interval,quota,paused=self.db.execute("SELECT next_at,interval_ms,quota,paused FROM engine_op WHERE op='Location'").fetchone()
        buckets=[dict(minute=minute,completed=count) for minute,count in self.db.execute("SELECT checked_at/60000,count(*) FROM aux_cache WHERE source='pi' AND checked_at>? GROUP BY checked_at/60000",(now-7200000,))]
        return dict(available=True,credentialsPresent=self.worker.credentials.is_file(),batch='pi-engine',batches=[],state='interrupted' if cfg['active'] and not self.p._running() else 'running' if cfg['active'] and not paused else 'paused-error' if paused else 'pausing' if self.p._running() else 'paused',running=self.p._running(),total=total,completed=completed,review=review,pending=max(0,total-completed-review),requests=self.db.execute("SELECT count(*) FROM engine_work WHERE op='Location' AND at>0").fetchone()[0],pauseReason=paused,intervalSeconds=interval/1000,nextAt=max(at,cfg['nextAt']),quota=json.loads(quota),lastCompletedAt=self.db.execute("SELECT max(checked_at) FROM aux_cache WHERE source='pi'").fetchone()[0],canDownload=False,known=self.db.execute("SELECT count(*) FROM aux_cache WHERE status='known'").fetchone()[0],missing=self.db.execute("SELECT count(*) FROM aux_cache WHERE status='missing'").fetchone()[0],progressBuckets=buckets,quotaWindowMs=900000)

    def diagnostic(self):
        cfg=self.config();now=int(time.time()*1000)
        running=[dict(userId=user_id,operation=op,ageSeconds=max(0,(now-at)//1000),dispatched=bool(dispatched)) for user_id,op,at,dispatched in self.db.execute("SELECT user_id,op,at,dispatched FROM engine_work WHERE state='running' ORDER BY at LIMIT 20")]
        evaluations=self.db.execute('SELECT count(*) FROM engine_evaluate_dirty').fetchone()[0]
        state=self.status()
        return dict(checkedAt=now,engine='pi-engine',active=cfg['active'],accounts=state['accounts'],muted=state['muted'],work=state['work'],operations=state['operations'],pendingRuleEvaluations=evaluations,runningTasks=running,locationSchedule=self.location_schedule(now),sharedNextAt=max(cfg['nextAt'],self.p.config()[4]),localIssue=self.p.local_issue,lastClaimMs=getattr(self.p,'last_claim_ms',dict(self.db.execute("SELECT name,offset FROM aux_cursor WHERE name='last-claim-ms'")).get('last-claim-ms')))

    def reviews(self):
        return [dict(userId=user_id,handle=handle,reason=reason,operation=op) for user_id,handle,reason,op in self.db.execute("SELECT w.user_id,a.handle,w.reason,w.op FROM engine_work w JOIN engine_account a ON a.user_id=w.user_id WHERE state='review' ORDER BY w.at DESC LIMIT 200")]

    def snapshot(self):
        # SQL-backed projection; never reconstruct the full Chrome storage object in RAM.
        cfg=self.config();now=int(time.time()*1000);start=now-86400000
        counts=dict(self.db.execute('SELECT status,count(*) FROM aux_cache GROUP BY status'));total=self.db.execute('SELECT count(*) FROM aux_mute').fetchone()[0];tool=self.db.execute('SELECT count(*) FROM aux_mute WHERE tool=1').fetchone()[0]
        exceptions=self.db.execute('SELECT count(*) FROM aux_allow').fetchone()[0];cache_total=sum(counts.values());pending=self.db.execute("SELECT count(*) FROM engine_account WHERE outcome IN ('pending','waiting-mute')").fetchone()[0]
        countries=[dict(label=label,count=count) for label,count in self.db.execute('SELECT based,count(*) FROM aux_mute GROUP BY based ORDER BY count(*) DESC,based')]
        regions=[dict(label=label,count=count) for label,count in self.db.execute('SELECT region,count(*) FROM aux_mute GROUP BY region ORDER BY count(*) DESC,region')]
        region_labels=set();located=0;comparable=0;mismatch=0
        for (body,) in self.db.execute('SELECT a.metadata FROM engine_account a JOIN aux_mute m ON m.user_id=a.user_id'):
            metadata=json.loads(body);based=metadata.get('based',{});via=metadata.get('via',{})
            if based.get('id'): located+=1
            if based.get('type')=='region': region_labels.add(based['label'])
            if based.get('iso2') and via.get('iso2'): comparable+=1;mismatch+=int(based['iso2']!=via['iso2'])
        display=lambda label: 'Region: '+label if label in region_labels else label
        events=[dict(at=at,label=display(label),tool=bool(is_tool)) for at,label,is_tool in self.db.execute('SELECT at,based,tool FROM aux_mute WHERE at>0')]
        def locations(since): return [dict(label=display(label) if label!='Location unavailable' else 'Unmapped / not provided',count=count) for label,count in self.db.execute('SELECT based,count(*) FROM aux_mute WHERE tool=1 AND at>? GROUP BY based ORDER BY count(*) DESC,based',(since,))]
        heat={}
        for field in ('based','via'):
            groups={'countries':{},'regions':{}};unlocated=0;encountered=0
            for user_id,metadata,outcome,seen,at,is_tool,allowed in self.db.execute('SELECT a.user_id,a.metadata,a.outcome,a.first_seen,m.at,m.tool,e.user_id FROM engine_account a LEFT JOIN aux_mute m ON m.user_id=a.user_id LEFT JOIN aux_allow e ON e.user_id=a.user_id'):
                # Imported baseline records do not become fabricated encounters.
                if not seen and at is None: continue
                encountered+=1;node=json.loads(metadata).get(field,{})
                if not node.get('id'): unlocated+=1;continue
                group=groups['countries' if node['type']=='country' else 'regions'];row=group.setdefault(node['id'],dict(id=node['id'],label=node['label'],total=0,muted=0,allowed=0,attention=0,queued=0,failed=0,toolMuted=0,muteDates=[],undatedMutes=0))
                row['total']+=1;row['allowed']+=int(allowed is not None);row['queued']+=int(outcome in ('pending','waiting-mute'));row['attention']+=int(outcome=='waiting-mute')
                if at is not None:
                    row['muted']+=1;row['toolMuted']+=int(is_tool)
                    if at>0: row['muteDates'].append(at)
                    else: row['undatedMutes']+=1
            heat[field]=dict(total=encountered,unlocated=unlocated,excludedBundled=0,**{key:[dict(row,percent=row['muted']/row['total']*100) for row in group.values()] for key,group in groups.items()})
        details=dict(schema=1,cache=dict(known=counts.get('known',0),missing=counts.get('missing',0),failed=counts.get('failed',0),waiting=sum(counts.get(key,0) for key in ('interrupted','rate-limited','server-busy'))),insights=dict(located=located,total=total,mismatch=mismatch,comparable=comparable,exceptions=exceptions,cacheTotal=cache_total),heat=heat,events=events,undatedAll=self.db.execute('SELECT count(*) FROM aux_mute WHERE at=0').fetchone()[0],undatedTool=self.db.execute('SELECT count(*) FROM aux_mute WHERE at=0 AND tool=1').fetchone()[0])
        muted,not_muted=self.db.execute("SELECT coalesce(sum(a.outcome='muted'),0),coalesce(sum(a.outcome='allowed'),0) FROM engine_account a LEFT JOIN engine_completion c ON c.user_id=a.user_id WHERE max(a.last_seen,coalesce(c.at,0))>?",(start,)).fetchone();resolved=muted+not_muted
        recent=self.db.execute('SELECT count(*) FROM aux_mute WHERE tool=1 AND at>?',(start,)).fetchone()[0]
        return dict(schema=1,source='pi',version='1.41.0',capturedAt=now,dashboard=dict(total=total,verified=tool,cacheTotal=cache_total,pending=pending,exceptions=exceptions,countries=countries,regions=regions,details=details),rules=dict(enabled=cfg['policy']['enabled'],matchConnectedVia=cfg['policy']['matchConnectedVia'],missingLocationAction=cfg['policy']['missingLocationAction'],labels=[row['label'] for row in cfg['policy']['rules']]),share=dict(total=recent,allTimeTotal=tool,locations=locations(start),allTimeLocations=locations(-1),investigated=dict(total=resolved,muted=muted,notMuted=not_muted,pending=0,failed=0,resolved=resolved,mutedPercent=muted/resolved*100 if resolved else 0,notMutedPercent=not_muted/resolved*100 if resolved else 0)))
