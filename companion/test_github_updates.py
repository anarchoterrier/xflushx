import base64
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from test_update_control import archive
from update_control import UpdateControl,VERSION,REPOSITORY,github_destination
from worker_control import WorkerError


def release(number=VERSION,**fields):
    name='xflushx-companion-'+number+'.zip'
    asset=dict(name=name,state='uploaded',id=123,size=100,digest=None,browser_download_url='https://github.com/'+REPOSITORY+'/releases/download/v'+number+'/'+name)
    return dict(draft=False,prerelease=False,assets=[dict(asset,**fields)])


class TestGitHubUpdates(unittest.TestCase):
    def test_selects_stable_companion_assets_and_caches_checks(self):
        with tempfile.TemporaryDirectory() as temporary,patch('update_control.VERSION','1.0.0'):
            updater=UpdateControl(temporary)
            entries=[release('1.0.1'),dict(release('9.0.0'),prerelease=True),release('1.0.2'),release('8.0.0',browser_download_url='https://evil.test/update.zip')]
            with patch('update_control.github_read',return_value=json.dumps(entries).encode()) as network:
                updater.check_github();updater.remote_thread.join(3)
                self.assertEqual(updater.remote_status()['latestVersion'],'1.0.2')
                self.assertEqual(updater.remote_status()['state'],'available')
                updater.check_github();self.assertEqual(network.call_count,1)

    def test_direct_download_uses_existing_installer_and_preserves_user_files(self):
        content=base64.b64decode(archive());asset=release(size=len(content),digest='sha256:'+hashlib.sha256(content).hexdigest())
        with tempfile.TemporaryDirectory() as temporary,patch('update_control.VERSION','1.0.0'):
            root=Path(temporary);(root/'private-state').write_bytes(b'saved user data');updater=UpdateControl(root)
            def read(url,limit,progress=None):
                self.assertTrue(url.startswith('https://api.github.com/repos/anarchoterrier/xflushx/releases'))
                if '/assets/' in url:
                    if progress: progress(len(content),len(content))
                    return content
                return json.dumps([asset]).encode()
            with patch('update_control.github_read',side_effect=read):
                updater.check_github();updater.remote_thread.join(3)
                updater.download_github();updater.remote_thread.join(3)
                self.assertEqual(updater.remote_status()['state'],'ready')
                with patch.object(updater,'preflight'): result=updater.finish_github()
                self.assertEqual(result['version'],VERSION);self.assertTrue(updater.pending_restart)
                self.assertEqual((root/'private-state').read_bytes(),b'saved user data')
                self.assertTrue((root/'companion/server.py').exists())

    def test_download_digest_failure_and_missing_releases_do_not_install(self):
        with tempfile.TemporaryDirectory() as temporary,patch('update_control.VERSION','1.0.0'):
            updater=UpdateControl(temporary)
            with patch('update_control.github_read',return_value=b'[]'):
                updater.check_github();updater.remote_thread.join(3)
            self.assertEqual(updater.remote_status()['state'],'no-release')
            updater.last_check=0
            data=b'not a verified ZIP';asset=release(size=len(data),digest='sha256:'+'0'*64)
            with patch('update_control.github_read',side_effect=lambda url,*args: data if '/assets/' in url else json.dumps([asset]).encode()):
                updater.check_github();updater.remote_thread.join(3);updater.download_github();updater.remote_thread.join(3)
            self.assertEqual(updater.remote_status()['state'],'failed');self.assertIsNone(updater.pending_archive)
            self.assertEqual(list(Path(temporary).iterdir()),[])

    def test_redirect_hosts_and_repository_are_fixed(self):
        for value in ['http://github.com/anarchoterrier/xflushx/releases/download/v1/a.zip','https://github.com/other/repo/releases/download/v1/a.zip','https://127.0.0.1/update.zip','https://release-assets.githubusercontent.com.evil.test/file','https://user:pass@github.com/anarchoterrier/xflushx/releases/download/v1/a.zip']:
            with self.assertRaises(WorkerError): github_destination(value)
        self.assertEqual(github_destination('https://release-assets.githubusercontent.com/public-asset'), 'https://release-assets.githubusercontent.com/public-asset')


if __name__=='__main__': unittest.main()
