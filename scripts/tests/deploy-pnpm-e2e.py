#!/usr/bin/env python3
"""Exercise deployment and rollback with local Git repositories and fake SSH/PM2."""
import json, os, pathlib, shutil, subprocess, tempfile

source_script = pathlib.Path(__file__).resolve().parents[1] / 'deploy.js'
node = pathlib.Path(os.environ.get('DEPLOY_TEST_NODE', shutil.which('node'))).resolve()
version = subprocess.check_output([str(node), '-p', 'process.versions.node'], text=True).strip()
if version != '24.23.0':
    raise SystemExit('Set DEPLOY_TEST_NODE to Node.js 24.23.0')

def run(args, cwd=None, env=None, check=True):
    return subprocess.run(args, cwd=cwd, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=check)

def write(path, text, executable=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    if executable: path.chmod(0o755)

with tempfile.TemporaryDirectory(prefix='stock-deploy-test-') as tmp:
    root = pathlib.Path(tmp); local = root/'local'; bare = root/'remote.git'; server = root/'server'; bins = root/'bin'; bins.mkdir()
    write(bins/'node', '''#!/bin/sh
set -eu
if [ "${1:-}" = "scripts/db-migrate.cjs" ]; then printf '%s\\n' "$NODE_ENV" >> "$TEST_MIGRATION_LOG"; exit; fi
exec "$DEPLOY_TEST_NODE" "$@"
''', True)
    write(bins/'pnpm', '''#!/bin/sh
set -eu
if [ "${1:-}" = "--version" ]; then echo 11.29.0; exit; fi
if [ "${1:-}" = "--dir" ]; then dest="$2"; shift 2; else dest="$PWD"; fi
if [ "${1:-}" = "install" ]; then mkdir -p "$dest/node_modules/.bin"; printf new-dependencies > "$dest/node_modules/marker"; printf '#!/bin/sh\\n' > "$dest/node_modules/.bin/next"; chmod +x "$dest/node_modules/.bin/next"; exit; fi
if [ "${1:-}" = "run" ] && [ "${2:-}" = "build" ]; then mkdir -p .next; printf '%s' "$TEST_BUILD_ID" > .next/BUILD_ID; exit; fi
exit 1
''', True)
    write(bins/'ssh', '''#!/bin/sh
for last do :; done
exec /bin/sh -c "$last"
''', True)
    write(bins/'pm2', '''#!/bin/sh
if [ "$1" = jlist ]; then printf '[{"name":"stock-watch","pm2_env":{"pm_cwd":"%s"}}]' "$DEPLOY_REMOTE_DIR"; exit; fi
if [ "$1" = restart ]; then echo restart >> "$TEST_RESTART_LOG"; exit; fi
exit 1
''', True)
    write(bins/'curl', '#!/bin/sh\n[ "${TEST_FAIL_HEALTH:-0}" != 1 ]\n', True)
    write(bins/'sleep', '#!/bin/sh\nexit 0\n', True)
    local.mkdir(); run(['git','init','-q','-b','main'], cwd=local)
    run(['git','config','user.email','fixture@example.invalid'],cwd=local);run(['git','config','user.name','Fixture'],cwd=local)
    write(local/'scripts/deploy.js', source_script.read_text())
    write(local/'package.json',json.dumps({'name':'fixture','version':'1.0.0','engines':{'node':version,'pnpm':'11.29.0'},'packageManager':'pnpm@11.29.0'}))
    write(local/'pnpm-lock.yaml','lockfileVersion: 9.0\n');write(local/'pnpm-workspace.yaml','storeDir: .pnpm-store\n');write(local/'.gitignore','node_modules/\n.next/\nconfig/\n.deploy-*\n')
    run(['git','add','.'],cwd=local);run(['git','commit','-qm','baseline'],cwd=local)
    run(['git','init','--bare','-q',str(bare)]);run(['git','remote','add','origin',str(bare)],cwd=local);run(['git','push','-qu','origin','main'],cwd=local)
    run(['git','clone','-q','--branch','main',str(bare),str(server)])
    write(server/'config/.env.production.local','fixture=1\n');write(server/'.next/BUILD_ID','original-build');write(server/'node_modules/marker','old-dependencies');write(server/'node_modules/.bin/next','#!/bin/sh\n',True)
    write(root/'dummy-key','fixture'); (root/'dummy-key').chmod(0o600)
    env={**os.environ,'PATH':str(bins)+os.pathsep+os.environ.get('PATH',''),'DEPLOY_TEST_NODE':str(node),'DEPLOY_HOST':'localhost','DEPLOY_USER':'fixture','DEPLOY_KEY_PATH':str(root/'dummy-key'),'DEPLOY_NODE_PATH':str(bins/'node'),'DEPLOY_REMOTE_NODE_DIR':str(bins),'DEPLOY_REMOTE_DIR':str(server),'TEST_RESTART_LOG':str(root/'restarts'),'TEST_MIGRATION_LOG':str(root/'migrations'),'TEST_BUILD_ID':'build-one','DEPLOY_CLEAN_LOCAL_BUILD':'false'}
    write(local/'.next/BUILD_ID','keep-local-build')
    write(local/'change.txt','release one');run(['git','add','.'],cwd=local);run(['git','commit','-qm','release one'],cwd=local);run(['git','push','-q'],cwd=local)
    result=run([str(node),'scripts/deploy.js'],cwd=local,env=env,check=False)
    if result.returncode: raise AssertionError('successful deployment failed:\n'+result.stdout)
    first=run(['git','rev-parse','HEAD'],cwd=local).stdout.strip();assert run(['git','rev-parse','HEAD'],cwd=server).stdout.strip()==first
    assert (server/'.next/BUILD_ID').read_text()=='build-one'; assert (server/'node_modules/marker').read_text()=='old-dependencies'
    assert (local/'.next/BUILD_ID').read_text()=='keep-local-build'
    assert (root/'migrations').read_text().splitlines()==['production']
    print('Success: committed source deployed; existing dependencies reused')
    write(local/'pnpm-lock.yaml','lockfileVersion: 9.0\n# changed dependency lock\n');run(['git','add','.'],cwd=local);run(['git','commit','-qm','dependency change'],cwd=local);run(['git','push','-q'],cwd=local)
    env.update(TEST_BUILD_ID='failed-build',TEST_FAIL_HEALTH='1')
    result=run([str(node),'scripts/deploy.js'],cwd=local,env=env,check=False)
    if result.returncode==0: raise AssertionError('failed health check was accepted')
    assert run(['git','rev-parse','HEAD'],cwd=server).stdout.strip()==first
    assert (server/'.next/BUILD_ID').read_text()=='build-one';assert (server/'node_modules/marker').read_text()=='old-dependencies'
    assert (root/'restarts').read_text().count('restart')>=3
    print('Success: failed health check restored code, build and dependencies')

    write(local/'.next/BUILD_ID','clean-local-build')
    env.update(TEST_BUILD_ID='build-two',TEST_FAIL_HEALTH='0',DEPLOY_CLEAN_LOCAL_BUILD='true')
    result=run([str(node),'scripts/deploy.js'],cwd=local,env=env,check=False)
    if result.returncode: raise AssertionError('dependency deployment failed:\n'+result.stdout)
    assert run(['git','rev-parse','HEAD'],cwd=server).stdout.strip()==run(['git','rev-parse','HEAD'],cwd=local).stdout.strip()
    assert (server/'.next/BUILD_ID').read_text()=='build-two';assert (server/'node_modules/marker').read_text()=='new-dependencies'
    assert not (local/'.next').exists()
    print('Success: changed lock installed and deployed pnpm dependencies')
