"""CI-only extraction of one hash-pinned Git fixture; never a system install."""
import hashlib,json,os,pathlib,stat,subprocess,sys,tarfile,tempfile

assert sys.platform=='linux' and os.uname().machine=='x86_64' and os.environ.get('GITHUB_ACTIONS')=='true'
parent=pathlib.Path(os.environ['RUNNER_TEMP']);assert parent.is_absolute() and parent.resolve()==parent
assert parent.stat().st_uid==os.getuid() and not parent.stat().st_mode&0o022
archive=pathlib.Path(sys.argv[1]);assert archive.parent==parent
metadata=archive.lstat();assert stat.S_ISREG(metadata.st_mode) and metadata.st_uid==os.getuid() and metadata.st_nlink==1
assert metadata.st_size==7264380
assert hashlib.sha256(archive.read_bytes()).hexdigest()=='637a85ddd6247fab13bdd0592f2f39aff04ce4dbf0655d3ab553ac359a38ce6f'
root=pathlib.Path(tempfile.mkdtemp(prefix='kt-private-git-',dir=parent));root.chmod(0o700)
for name in ['home','git-exec']:(root/name).mkdir(mode=0o700)
process=subprocess.Popen(['dpkg-deb','--fsys-tarfile',str(archive)],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
try:
 found=False
 with tarfile.open(fileobj=process.stdout,mode='r|')as contents:
  for member in contents:
   if member.name not in ['./usr/bin/git','usr/bin/git']:continue
   assert not found and member.isfile() and 0<member.size<=16777216
   found=True
   with contents.extractfile(member)as source,(root/'git').open('xb')as destination:
    remaining=member.size
    while remaining:
     chunk=source.read(min(65536,remaining));assert chunk;destination.write(chunk);remaining-=len(chunk)
 assert found and process.wait(timeout=10)==0
finally:
 if process.poll()is None:process.kill();process.wait(timeout=5)
 process.stdout.close()
binary=root/'git';binary.chmod(0o700)
digest=hashlib.sha256(binary.read_bytes()).hexdigest()
assert digest=='2540879925a6881e3877ff7e3330746ba3027b04edf16a3a12dccd1644c4f32d'
environment={'PATH':'/usr/bin:/bin','HOME':str(root/'home'),'LANG':'C','LC_ALL':'C','GIT_CONFIG_NOSYSTEM':'1',
 'GIT_CONFIG_GLOBAL':'/dev/null','GIT_ATTR_NOSYSTEM':'1','GIT_EXEC_PATH':str(root/'git-exec')}
assert subprocess.check_output([str(binary),'--version'],cwd=root,env=environment,timeout=5)==b'git version 2.39.5\n'
with pathlib.Path(os.environ['GITHUB_ENV']).open('a',encoding='utf-8')as output:
 # Publish fixture data only. Git/HOME overrides must not leak into checkout's
 # post-action cleanup. The workflow scopes exec-path to the test step alone.
 for key,value in {'KT_INDEX_TEST_GIT':str(binary),'KT_INDEX_TEST_GIT_SHA256':digest,
   'KT_INDEX_TEST_GIT_EXEC_PATH':str(root/'git-exec')}.items():output.write(key+'='+value+'\n')
print(json.dumps({'fixture':'Debian Git 2.39.5','sha256':digest,'systemInstallation':False}))
