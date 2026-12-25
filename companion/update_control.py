"""Authenticated local bundle installer. Never replaces user state or launches a shell."""
import base64
import hashlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, HTTPRedirectHandler, build_opener
from urllib.error import HTTPError, URLError
from worker_control import WorkerError

VERSION = '1.41.10'
MAX_ARCHIVE = 8 * 1024 * 1024
MAX_EXPANDED = 16 * 1024 * 1024
MANIFEST = 'companion/update-manifest.json'
REPOSITORY = 'anarchoterrier/xflushx'
RELEASES_URL = 'https://api.github.com/repos/' + REPOSITORY + '/releases?per_page=30'
PUBLIC_FILES = (
    'companion/server.py', 'companion/worker_control.py', 'companion/dashboard_data.py',
    'companion/processing_control.py', 'companion/update_control.py',
    'companion/processing-worker.cjs', 'companion/index.html', 'companion/app.js',
    'companion/worker-ui.js', 'companion/live-metrics.js', 'companion/companion-dashboard.js',
    'companion/processing-ui.js', 'companion/update-ui.js', 'companion/style.css',
    'companion/location-queue-worker.cjs', 'companion/worker-location-probe.cjs',
    'companion/worker-http2-transport.cjs', 'companion/private-probe-prompts.cjs',
    'companion/location-request-template.browser-headers.example.json',
    'companion/location-request-template.example.json', 'companion/GUI-WORKER-GUIDE.md',
    'companion/PI-LOCATION-WORKER-GUIDE.md', 'companion/README.md',
    'extension/api.js', 'extension/pi-location-model.js', 'extension/reply-discovery-model.js',
    'extension/geography.js', 'extension/regions.js', 'extension/map-shapes.js',
    'extension/options.css', 'extension/icons/feed-sieve-48.png',
    'extension/activity-share-model.js', 'extension/activity-share-render.js', 'extension/heat-map.js',
)


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{1,5}\.\d{1,5}\.\d{1,5}', value):
        raise WorkerError('Unsupported companion update version.', 400)
    return tuple(map(int, value.split('.')))


def github_destination(url):
    parsed=urlsplit(url)
    if parsed.scheme!='https' or parsed.username or parsed.password or parsed.fragment or parsed.port not in (None,443):
        raise WorkerError('GitHub returned an unsupported download destination.')
    if parsed.hostname=='api.github.com': allowed=parsed.path.startswith('/repos/'+REPOSITORY+'/releases')
    elif parsed.hostname=='github.com': allowed=parsed.path.startswith('/'+REPOSITORY+'/releases/download/')
    else: allowed=parsed.hostname in ('release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com')
    if not allowed: raise WorkerError('GitHub returned an unsupported download destination.')
    return url


class GitHubRedirect(HTTPRedirectHandler):
    def redirect_request(self,request,fp,code,msg,headers,newurl):
        github_destination(newurl)
        return super().redirect_request(request,fp,code,msg,headers,newurl)


def github_read(url,limit,progress=None):
    """Public fixed-repository downloads; no local/session authorization is forwarded."""
    github_destination(url)
    accept='application/vnd.github+json' if url==RELEASES_URL else 'application/octet-stream'
    request=Request(url,headers={'Accept':accept,'User-Agent':'xflushx-companion/'+VERSION,'X-GitHub-Api-Version':'2026-03-10'})
    try:
        started=time.monotonic();parts=[];count=0
        with build_opener(GitHubRedirect()).open(request,timeout=20) as response:
            github_destination(response.geturl())
            length=response.headers.get('Content-Length')
            if length and (not length.isdecimal() or int(length)>limit): raise WorkerError('GitHub download exceeds its size limit.')
            while True:
                if time.monotonic()-started>90: raise WorkerError('GitHub download timed out. Existing application files are unchanged.')
                chunk=response.read(min(65536,limit-count+1))
                if not chunk: break
                count+=len(chunk)
                if count>limit: raise WorkerError('GitHub download exceeds its size limit.')
                parts.append(chunk)
                if progress: progress(count,int(length) if length else 0)
        return b''.join(parts)
    except HTTPError as error:
        if error.code==404: raise WorkerError('Published companion releases could not be found. The repository must be public and contain a companion release ZIP.') from None
        if error.code in (403,429): raise WorkerError('GitHub temporarily limited the request. Try checking again later.') from None
        raise WorkerError('GitHub could not complete the download. Existing application files are unchanged.') from None
    except (OSError,URLError,TimeoutError,ValueError):
        raise WorkerError('Could not reach GitHub. Check the Pi internet connection and try again.') from None


class UpdateControl:
    def __init__(self, root, node=None):
        self.root = Path(root).resolve()
        self.node = node or shutil.which('node')
        self.pending_restart = False
        self.last = None
        self.remote_lock=threading.Lock()
        self.remote_thread=None
        self.remote={'state':'idle','message':'Check published companion releases on GitHub.'}
        self.candidate=None
        self.pending_archive=None
        self.last_check=0

    def status(self):
        return {'version': VERSION, 'pendingRestart': self.pending_restart,
                'lastInstall': self.last, 'maxArchiveBytes': MAX_ARCHIVE,'github':self.remote_status()}

    def remote_status(self):
        with self.remote_lock: return dict(self.remote)

    def remote_set(self,**fields):
        with self.remote_lock: self.remote.update(fields)

    def check_github(self):
        if self.pending_restart: raise WorkerError('The companion is already restarting for an update.')
        if self.remote_status()['state'] in ('checking','downloading','ready','installing'): return self.status()
        if self.last_check and time.monotonic()-self.last_check<60: return self.status()
        self.last_check=time.monotonic();self.candidate=None
        self.remote_set(state='checking',message='Checking published companion releases…',available=False)
        self.remote_thread=threading.Thread(target=self._check_github,daemon=True,name='xflushx-update-check')
        self.remote_thread.start()
        return self.status()

    def _check_github(self):
        try:
            releases=json.loads(github_read(RELEASES_URL,2*1024*1024))
            if not isinstance(releases,list) or len(releases)>30: raise WorkerError('GitHub returned an unsupported releases list.')
            choices=[]
            for release in releases:
                if not isinstance(release,dict) or release.get('draft') or release.get('prerelease'): continue
                assets=release.get('assets',[])
                if not isinstance(assets,list) or len(assets)>200: continue
                for asset in assets:
                    if not isinstance(asset,dict): continue
                    name=asset.get('name','');match=re.fullmatch(r'xflushx-companion-(\d{1,5}\.\d{1,5}\.\d{1,5})\.zip',name) if isinstance(name,str) else None
                    if not match or asset.get('state')!='uploaded' or type(asset.get('id')) is not int or asset['id']<=0 or type(asset.get('size')) is not int or not 0<asset['size']<=MAX_ARCHIVE: continue
                    address=asset.get('browser_download_url','')
                    if not isinstance(address,str): continue
                    parsed=urlsplit(address)
                    if parsed.scheme!='https' or parsed.netloc!='github.com' or parsed.query or parsed.fragment or not re.fullmatch('/'+REPOSITORY+r'/releases/download/[-A-Za-z0-9._]+/'+re.escape(name),parsed.path): continue
                    digest=asset.get('digest')
                    if digest is not None and (not isinstance(digest,str) or not re.fullmatch(r'sha256:[a-f0-9]{64}',digest)): continue
                    choices.append(dict(version=match[1],size=asset['size'],assetId=asset['id'],digest=digest))
            if not choices:
                self.remote_set(state='no-release',available=False,message='No companion update ZIP is published yet. Published releases must include xflushx-companion-VERSION.zip. Manual ZIP installation remains available.')
                return
            selected=max(choices,key=lambda item:version(item['version']))
            if version(selected['version'])<=version(VERSION):
                self.remote_set(state='current',available=False,message='No newer published companion release is available.',latestVersion=selected['version'])
                return
            self.candidate=selected
            self.remote_set(state='available',available=True,latestVersion=selected['version'],size=selected['size'],message='Companion '+selected['version']+' is available from GitHub.')
        except Exception as error:
            self.remote_set(state='failed',available=False,message=str(error) if isinstance(error,WorkerError) else 'GitHub update metadata could not be validated. No application files were changed.')

    def download_github(self):
        if self.pending_restart: raise WorkerError('The companion is already restarting for an update.')
        if self.remote_status()['state']!='available' or not self.candidate: raise WorkerError('Check GitHub and select an available companion release first.')
        selected=dict(self.candidate)
        self.remote_set(state='downloading',available=False,received=0,message='Downloading companion '+selected['version']+' directly to the Pi…')
        self.remote_thread=threading.Thread(target=self._download_github,args=(selected,),daemon=True,name='xflushx-update-download')
        self.remote_thread.start()
        return self.status()

    def _download_github(self,selected):
        try:
            data=github_read('https://api.github.com/repos/'+REPOSITORY+'/releases/assets/'+str(selected['assetId']),MAX_ARCHIVE,lambda received,total:self.remote_set(received=received,size=selected['size']))
            if len(data)!=selected['size'] or selected['digest'] and hashlib.sha256(data).hexdigest()!=selected['digest'][7:]: raise WorkerError('The GitHub download did not match the published asset. No application files were changed.')
            encoded=base64.b64encode(data).decode()
            manifest,_=self.unpack(encoded)
            if manifest['version']!=selected['version']: raise WorkerError('The companion version inside the ZIP does not match the selected release.')
            self.pending_archive=encoded
            self.remote_set(state='ready',message='Download complete. Validating and installing application files…')
        except Exception as error:
            self.pending_archive=None
            self.remote_set(state='failed',available=False,message=str(error) if isinstance(error,WorkerError) else 'The GitHub download could not be validated. Existing application files are unchanged.')

    def finish_github(self):
        if self.remote_status()['state']!='ready' or self.pending_archive is None: return None
        encoded=self.pending_archive;self.pending_archive=None
        self.remote_set(state='installing',message='Validating and installing the downloaded companion…')
        try:
            result=self.install({'archive':encoded},from_remote=True)
            self.remote_set(state='installed',message=result['message'])
            return result
        except Exception as error:
            self.remote_set(state='failed',message=str(error) if isinstance(error,WorkerError) else 'Installation could not finish. Check the local companion; saved queues are preserved.')
            return None

    def unpack(self, encoded):
        if not isinstance(encoded, str) or len(encoded) > (MAX_ARCHIVE * 4 // 3 + 8):
            raise WorkerError('Choose a companion update ZIP under 8 MiB.', 400)
        try:
            raw = base64.b64decode(encoded, validate=True)
            if not raw or len(raw) > MAX_ARCHIVE: raise ValueError()
            files = {}
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                infos = archive.infolist()
                if len(infos) > 100 or sum(row.file_size for row in infos) > MAX_EXPANDED: raise ValueError()
                for row in infos:
                    name = row.filename.replace('\\', '/')
                    if row.is_dir():
                        if name not in ('companion/', 'extension/', 'extension/icons/'): raise ValueError()
                        continue
                    if name not in (*PUBLIC_FILES, MANIFEST, 'SHA256SUMS') or name in files: raise ValueError()
                    if row.flag_bits & 1 or stat.S_ISLNK(row.external_attr >> 16) or row.file_size > MAX_ARCHIVE: raise ValueError()
                    files[name] = archive.read(row)
            if set(files) - {'SHA256SUMS'} != set(PUBLIC_FILES) | {MANIFEST}: raise ValueError()
            manifest = json.loads(files[MANIFEST])
            if manifest.get('schema') != 1 or manifest.get('kind') != 'xflushx-companion-update': raise ValueError()
            if version(manifest.get('version')) < version(VERSION):
                raise WorkerError('This bundle is older than the installed companion.', 400)
            hashes = manifest.get('files')
            if not isinstance(hashes, dict) or set(hashes) != set(PUBLIC_FILES): raise ValueError()
            for name in PUBLIC_FILES:
                if hashes[name] != hashlib.sha256(files[name]).hexdigest(): raise ValueError()
            # The displayed package version must match its actual server module.
            match = re.search(rb"^VERSION = '([0-9.]+)'", files['companion/update_control.py'], re.M)
            if not match or match[1].decode() != manifest['version']: raise ValueError()
            return manifest, {name: files[name] for name in (*PUBLIC_FILES, MANIFEST)}
        except WorkerError: raise
        except (ValueError, KeyError, TypeError, UnicodeError, zipfile.BadZipFile, RuntimeError, EOFError, OSError):
            raise WorkerError('Invalid companion update ZIP. No application files were changed.', 400) from None

    def target(self, name):
        target = self.root / name
        if not target.resolve().is_relative_to(self.root): raise WorkerError('Update destination is outside the application.')
        for part in (target, *target.parents):
            if part == self.root: break
            if part.is_symlink(): raise WorkerError('Update destination contains a symbolic link.')
        if target.exists() and not target.is_file(): raise WorkerError('Update destination is not a regular file.')
        return target

    def preflight(self, files):
        if not self.node: raise WorkerError('Node is required to validate this companion update.')
        try:
            with tempfile.TemporaryDirectory(prefix='xflushx-update-') as temporary:
                stage = Path(temporary)
                for name, body in files.items():
                    target = stage / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(body)
                    if name.endswith('.py'): compile(body, name, 'exec')
                    if name.endswith(('.js', '.cjs')):
                        result = subprocess.run([self.node, '--check', str(target)], stdin=subprocess.DEVNULL,
                                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
                        if result.returncode: raise ValueError()
                result = subprocess.run([sys.executable, '-I', '-B', '-c',
                    'import sys; sys.path.insert(0,sys.argv[1]); import server', str(stage / 'companion')],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
                if result.returncode: raise ValueError()
        except (ValueError, SyntaxError, OSError, subprocess.SubprocessError):
            raise WorkerError('Update validation failed. Existing application files and queues are unchanged.') from None

    @staticmethod
    def write(target, body):
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_name(target.name + '.update-' + uuid.uuid4().hex)
        try:
            with open(temporary, 'xb') as output:
                output.write(body); output.flush(); os.fsync(output.fileno())
            os.replace(temporary, target)
        finally:
            if temporary.exists(): temporary.unlink()

    def install(self, value, from_remote=False):
        if self.pending_restart: raise WorkerError('The companion is already restarting for an update.')
        if not from_remote and self.remote_status()['state'] in ('checking','downloading','ready','installing'): raise WorkerError('Wait for the GitHub update operation to finish before uploading another ZIP.')
        manifest, files = self.unpack(value.get('archive'))
        self.preflight(files)
        targets = {name: self.target(name) for name in files}
        saved = {name: path.read_bytes() if path.exists() else None for name, path in targets.items()}
        folder = self.root / '.companion-updates'
        if folder.is_symlink(): raise WorkerError('Invalid update backup directory.')
        backup = folder / uuid.uuid4().hex
        backup.mkdir(parents=True, mode=0o700)
        for name, body in saved.items():
            if body is not None: self.write(backup / name, body)
        self.write(backup / 'backup.json', json.dumps({'version': VERSION, 'files': list(saved)}).encode())
        installed = []
        try:
            for name, body in files.items():
                self.write(targets[name], body)
                installed.append(name)
        except OSError:
            rollback_failed = False
            for name in reversed(installed):
                try:
                    if saved[name] is None: targets[name].unlink(missing_ok=True)
                    else: self.write(targets[name], saved[name])
                except OSError: rollback_failed = True
            raise WorkerError('Update could not finish. ' + ('Application-file recovery needs attention; the backup is retained.' if rollback_failed else 'Previous application files were restored.') + ' User data and queues were not modified.') from None
        self.last = {'version': manifest['version'], 'files': len(files)}
        self.pending_restart = True
        return {'installed': True, 'version': manifest['version'], 'restartRequired': True,
                'message': 'Companion updated. The web server is reloading; existing workers and queues are preserved.'}
