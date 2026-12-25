"""Local process controller. Only fixed worker commands; never serves credentials."""
import collections
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

MAX_QUEUE = 32 * 1024 * 1024
SAFE_NAME = re.compile(r"[A-Za-z0-9_-]{1,100}\Z")

class WorkerError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def atomic_json(file, value):
    file = Path(file)
    temp = file.with_name(file.name + '.web-tmp')
    with open(temp, 'w', encoding='utf-8') as out:
        json.dump(value, out, separators=(',', ':'))
        out.flush()
        os.fsync(out.fileno())
    os.replace(temp, file)


def read_json(file, limit=32768):
    file = Path(file)
    if file.stat().st_size > limit:
        raise WorkerError('Saved worker file exceeds its limit.')
    with open(file, encoding='utf-8-sig') as source:
        return json.load(source)


def clean_queue(value):
    def stamp(n): return type(n) is int and 0 <= n <= 10**15
    def identity(v): return isinstance(v, str) and re.fullmatch(r'[0-9]{1,25}', v)
    if not isinstance(value, dict) or type(value.get('schema')) is not int or value['schema'] != 1 or value.get('kind') != 'xflushx-location-work':
        raise WorkerError('Choose an exported Pi location queue JSON file.', 400)
    token = value.get('batchId')
    if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9-]{16,80}', token) or not identity(value.get('viewer')) or not all(stamp(value.get(key)) for key in ('createdAt', 'notBefore')):
        raise WorkerError('Invalid queue identity or timing.', 400)
    interval = value.get('intervalMs')
    jobs = value.get('jobs')
    if type(interval) is not int or not 5000 <= interval <= 3600000 or not isinstance(jobs, list) or not 1 <= len(jobs) <= 100000:
        raise WorkerError('Invalid queue size or interval.', 400)
    seen, cleaned = set(), []
    for job in jobs:
        if not isinstance(job, dict) or not identity(job.get('userId')) or job['userId'] == value['viewer'] or job['userId'] in seen or not isinstance(job.get('handle'), str) or not re.fullmatch(r'[A-Za-z0-9_]{1,15}', job['handle']) or not stamp(job.get('enqueuedAt')):
            raise WorkerError('Invalid or duplicate queue account.', 400)
        seen.add(job['userId'])
        cleaned.append(dict(userId=job['userId'], handle=job['handle'].lower(), enqueuedAt=job['enqueuedAt']))
    return dict(schema=1, kind=value['kind'], batchId=token, viewer=value['viewer'], createdAt=value['createdAt'], notBefore=value['notBefore'], intervalMs=interval, jobs=cleaned)


def pid_exists(pid):
    if os.name == 'nt':
        # Windows os.kill(pid, 0) is not a portable read-only existence check.
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x1000, False, pid)
        if not handle: return ctypes.get_last_error() == 5
        try:
            code = wintypes.DWORD()
            return not kernel.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value == 259
        finally: kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError: return False
    except PermissionError: return True


class WorkerControl:
    def __init__(self, root, code_root, credentials, node=None):
        self.root = Path(root).expanduser().resolve()
        self.code_root = Path(code_root).resolve()
        self.credentials = Path(credentials).expanduser().resolve()
        self.node = node or shutil.which('node')
        self.script = self.code_root / 'companion/location-queue-worker.cjs'
        self.template = self.code_root / 'companion/location-request-template.browser-headers.example.json'
        self.processes = {}
        self.root.mkdir(parents=True, exist_ok=True)

    def _dir(self, name):
        if not isinstance(name, str) or not SAFE_NAME.fullmatch(name):
            raise WorkerError('Invalid batch selection.', 400)
        directory = (self.root / name).resolve()
        if directory.parent != self.root:
            raise WorkerError('Invalid batch selection.', 400)
        return directory

    def _names(self):
        return sorted(p.name for p in self.root.iterdir() if p.is_dir() and SAFE_NAME.fullmatch(p.name) and not p.is_symlink() and (p / 'progress.json').is_file())[:200]

    def _selected(self):
        try:
            name = read_json(self.root / 'selection.json').get('batch')
            if self._dir(name).joinpath('progress.json').is_file(): return name
        except (OSError, ValueError, WorkerError, AttributeError): pass
        names = self._names()
        if not names: return None
        # Adopt an existing CLI batch without changing its progress or journal.
        name = max(names, key=lambda n: (self.root / n / 'progress.json').stat().st_mtime)
        atomic_json(self.root / 'selection.json', {'batch': name})
        return name

    def _running(self, name):
        child = self.processes.get(name)
        if child is not None:
            if child.poll() is None: return True
            self.processes.pop(name, None)
        try:
            pid = read_json(self._dir(name) / 'worker.lock', 1024).get('pid')
            if type(pid) is not int or pid <= 0: return False
            return pid_exists(pid)
        except ProcessLookupError: return False
        except PermissionError: return True
        except (OSError, ValueError, WorkerError, AttributeError): return False

    def _invoke(self, *args):
        if not self.node or not self.script.is_file():
            raise WorkerError('Node or the location worker is not installed on this companion.', 503)
        try:
            result = subprocess.run([self.node, str(self.script), *map(str, args)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, cwd=str(self.code_root), check=False)
        except (OSError, subprocess.TimeoutExpired):
            raise WorkerError('The local worker command could not finish. Existing progress is preserved.') from None
        if result.returncode:
            # Accept only known categories; never return raw stderr or file contents.
            categories = {'worker-lock-present':'The worker still has a lock. Wait for it to stop before downloading results.','missing-file':'A required local worker or state file is missing.','invalid-json':'A saved local JSON file is invalid. Existing progress is preserved.'}
            try:
                report=json.loads(result.stderr[-8192:]) if result.stderr else {}
            except (ValueError,UnicodeError): report={}
            raise WorkerError(categories.get(report.get('category'),'The worker refused this operation. It may still be stopping or have a saved lock; progress is preserved.'))
        try: return json.loads(result.stdout)
        except (ValueError, UnicodeError): raise WorkerError('The worker returned an invalid status.') from None

    def status(self):
        name = self._selected()
        base = dict(available=bool(self.node and self.script.is_file() and self.template.is_file()), credentialsPresent=self.credentials.is_file(), batch=name, batches=self._names(), state='no-queue', running=False, total=0, completed=0, review=0, pending=0, requests=0, pauseReason='', intervalSeconds=None, nextAt=None, quota=[], lastCompletedAt=None)
        if not name: return base
        directory = self._dir(name)
        meta = read_json(directory / 'progress.json')
        def count(key):
            value = meta.get(key, 0)
            return value if type(value) is int and 0 <= value <= 10**15 else 0
        for key in ('total','completed','review','requests','nextAt','lastCompletedAt'): base[key] = count(key)
        base['pending'] = max(0, base['total'] - base['completed'] - base['review'])
        interval = count('intervalMs')
        base['intervalSeconds'] = interval / 1000 if interval else None
        allowed = {'authentication-rejected','access-denied','http-not-found','network-or-timeout','response-too-large','api-error','unexpected-response','redirect-not-followed','lookup-failed','consecutive-profile-missing'}
        reason = meta.get('pauseReason', '')
        base['pauseReason'] = reason if reason in allowed else ('worker-error' if reason else '')
        for item in (meta.get('quotas') or [])[:2]:
            if isinstance(item, dict) and all(type(item.get(k)) is int and 0 <= item[k] <= 10**15 for k in ('limit','remaining','reset')):
                base['quota'].append({k:item[k] for k in ('limit','remaining','reset')})
        try: control = read_json(directory / 'web-control.json')
        except (OSError, ValueError, WorkerError): control = {}
        running = self._running(name)
        base['running'] = running
        now = int(time.time()*1000)
        if running:
            base['state'] = ('pausing' if control.get('intent') == 'paused' else 'stopping') if (directory / 'stop-request.json').exists() else ('cooldown' if any(q['remaining'] == 0 and q['reset'] > now for q in base['quota']) or base['nextAt'] > now + interval + 1500 else 'running')
        elif not base['pending']: base['state'] = 'complete'
        elif base['pauseReason']: base['state'] = 'paused-error'
        elif control.get('intent') in ('paused','stopped'): base['state'] = control['intent']
        elif control.get('intent') == 'running': base['state'] = 'interrupted'
        else: base['state'] = 'ready'
        if base['state'] == 'interrupted':
            try:
                with open(directory / 'worker.log','rb') as log:
                    log.seek(0,2)
                    log.seek(max(0,log.tell()-16384))
                    for line in reversed(log.read().splitlines()):
                        try: report=json.loads(line)
                        except (ValueError,UnicodeError): continue
                        category=report.get('category') if isinstance(report,dict) else None
                        if category in {'worker-lock-present','missing-file','access-denied','invalid-json','local-validation-error'}:
                            base['pauseReason']='local-'+category
                        break
            except OSError: pass
        base['known']=count('known');base['missing']=count('missing');base['quotaWindowMs']=max(900000,count('quotaWindowMs'));base['progressBuckets']=[{'minute':row['minute'],'completed':row['completed']} for row in (meta.get('progressBuckets') or [])[-120:] if isinstance(row,dict) and type(row.get('minute')) is int and type(row.get('completed')) is int and row['completed']>=0]
        base['canDownload'] = not running
        return base

    def upload(self, value):
        queue = clean_queue(value)
        # Avoid creating a second state directory for a batch already run via CLI.
        name = None
        for candidate in self._names():
            meta = read_json(self._dir(candidate) / 'progress.json')
            if meta.get('batchId') == queue['batchId']: name = candidate; break
        name = name or 'batch-' + queue['batchId']
        directory = self._dir(name)
        for existing in self._names():
            if existing != name and self._running(existing):
                raise WorkerError('Stop the other running batch before importing a new queue.')
        if (directory / 'batch.json').exists():
            if clean_queue(read_json(directory / 'batch.json', MAX_QUEUE)) != queue:
                raise WorkerError('This batch identity already has different saved jobs. Existing progress is preserved.')
        else:
            directory.mkdir(mode=0o700, exist_ok=True)
            source = directory / 'uploaded-queue.json'
            atomic_json(source, queue)
            self._invoke('--init', '--queue', source, '--state', directory)
        atomic_json(self.root / 'selection.json', {'batch': name})
        return self.status()

    def select(self, name):
        if name not in self._names(): raise WorkerError('Unknown batch.', 400)
        for existing in self._names():
            if existing != name and self._running(existing): raise WorkerError('Stop the current batch before switching.')
        atomic_json(self.root / 'selection.json', {'batch': name})
        return self.status()

    def command(self, action):
        if action not in ('start','pause','resume','stop'): raise WorkerError('Unsupported worker action.', 400)
        status = self.status()
        if not status['batch']: raise WorkerError('Import an exported location queue first.')
        directory = self._dir(status['batch'])
        if action in ('pause','stop'):
            atomic_json(directory / 'web-control.json', {'intent':'paused' if action == 'pause' else 'stopped'})
            if status['running']: atomic_json(directory / 'stop-request.json', {'stop':True})
            return self.status()
        if status['running']: return status
        if not status['available'] or not status['credentialsPresent']: raise WorkerError('The worker or local credential file is missing. Credentials are never entered into this dashboard.', 503)
        if not status['pending']: return status
        for existing in self._names():
            if existing != status['batch'] and self._running(existing): raise WorkerError('Another batch is already running.')
        args = [self.node, str(self.script), '--run', '--state', str(directory), '--credentials-file', str(self.credentials), '--template', str(self.template), '--resume', '--recover-lock']
        atomic_json(directory / 'web-control.json', {'intent':'running'})
        try:
            with open(directory / 'worker.log', 'ab', buffering=0) as log:
                self.processes[status['batch']] = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=log, stderr=log, cwd=str(self.code_root), start_new_session=True)
        except OSError:
            atomic_json(directory / 'web-control.json', {'intent':'stopped'})
            raise WorkerError('The local worker could not start. No queue data was removed.') from None
        return self.status()

    def download(self):
        status = self.status()
        if not status['batch']: raise WorkerError('No queue has been imported.')
        if status['running']: raise WorkerError('Pause or stop the worker, then wait for the current request to finish before downloading results.')
        directory = self._dir(status['batch'])
        output = directory / 'dashboard-results.json'
        self._invoke('--export-results','--state',directory,'--out',output)
        if not output.is_file() or output.stat().st_size > MAX_QUEUE: raise WorkerError('The result file could not be prepared.')
        return output

    def diagnostic(self):
        status = self.status()
        report = {'checkedAt':int(time.time()*1000),'status':status,'lastAccount':None,'lastIssue':None,'responseDetailsAvailable':False}
        name=status.get('batch')
        if not name: return report
        directory=self._dir(name)
        meta=read_json(directory/'progress.json')
        issue=meta.get('lastIssue')
        if isinstance(issue,dict):
            clean={}
            for key in ('at','httpStatus'):
                value=issue.get(key)
                if type(value) is int and 0 <= value <= 10**15: clean[key]=value
            enums={'failureKind':{'response-too-large','rate-limited','server-busy','authentication-rejected','access-denied','http-not-found','redirect-not-followed','identity-rejected','api-error','network-or-timeout','http-error','response-read-failed','unexpected-response','lookup-failed'},'responseFormat':{'json','non-json','empty','none'},'parserIssue':{'non-json-or-empty','user-result-missing','identity-mismatch','invalid-location-type','invalid-source-type','unspecified'}}
            for key,allowed in enums.items():
                if issue.get(key) in allowed: clean[key]=issue[key]
            clean['apiErrorCodes']=[code for code in (issue.get('apiErrorCodes') or [])[:5] if isinstance(code,str) and re.fullmatch(r'[0-9]{1,6}',code)]
            shape=issue.get('responseShape')
            if isinstance(shape,dict):
                public={key:shape[key] for key in ('dataPresent','resultContainerPresent','userResultPresent','numericIdPresent','aboutProfilePresent') if type(shape.get(key)) is bool}
                if shape.get('identityMatches') is None or type(shape.get('identityMatches')) is bool: public['identityMatches']=shape.get('identityMatches')
                for key in ('labelType','sourceType','accuracyType'):
                    if shape.get(key) in {'absent','null','array','string','number','object','boolean','undefined'}: public[key]=shape[key]
                if shape.get('userType') in {'User','UserUnavailable','UserTombstone','UserSuspended','UserNotFound','other','absent'}: public['userType']=shape['userType']
                clean['responseShape']=public
            report['lastIssue']=clean
            report['responseDetailsAvailable']=bool(clean.get('responseFormat'))
        user_id=issue.get('userId') if isinstance(issue,dict) else None
        if not isinstance(user_id,str) or not re.fullmatch(r'[0-9]{1,25}',user_id):
            try:
                with open(directory/'journal.jsonl','rb') as journal:
                    journal.seek(0,2)
                    journal.seek(max(0,journal.tell()-16384))
                    for line in reversed(journal.read().splitlines()):
                        try: event=json.loads(line)
                        except (ValueError,UnicodeError): continue
                        candidate=event.get('userId') if isinstance(event,dict) else None
                        if isinstance(candidate,str) and re.fullmatch(r'[0-9]{1,25}',candidate):
                            user_id=candidate
                            break
            except FileNotFoundError: pass
        if isinstance(user_id,str) and re.fullmatch(r'[0-9]{1,25}',user_id):
            work=clean_queue(read_json(directory/'batch.json',MAX_QUEUE))
            job=next((job for job in work['jobs'] if job['userId']==user_id),None)
            if job: report['lastAccount']={'userId':job['userId'],'handle':job['handle']}
        return report

    def reviews(self):
        name = self._selected()
        if not name: return []
        directory = self._dir(name)
        recent = collections.deque(maxlen=50)
        try:
            with open(directory / 'journal.jsonl', encoding='utf-8') as source:
                for line in source:
                    if len(line) > 4096: raise WorkerError('Invalid journal entry.')
                    try: event = json.loads(line)
                    except ValueError: continue  # An in-progress final write can be retried later.
                    if event.get('type') == 'review' and event.get('reason') in ('identity-rejected','interrupted-request') and isinstance(event.get('userId'),str) and re.fullmatch(r'[0-9]{1,25}',event['userId']):
                        recent.append({'userId':event['userId'],'reason':event['reason'],**({'detail':'user-result-missing'} if event.get('detail')=='user-result-missing' else {})})
        except FileNotFoundError: return []
        if not recent: return []
        needed = {row['userId'] for row in recent}
        handles = {job['userId']:job['handle'] for job in clean_queue(read_json(directory / 'batch.json',MAX_QUEUE))['jobs'] if job['userId'] in needed}
        return [dict(row,handle=handles.get(row['userId'],'')) for row in recent]
