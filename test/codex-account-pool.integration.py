import base64
import hashlib
import json
import os
import pathlib
import pty
import select
import shlex
import shutil
import subprocess
import tempfile
import time

root = pathlib.Path(tempfile.mkdtemp(prefix='codex-pool-integration-'))
repo = pathlib.Path(__file__).resolve().parent.parent
codex_auth = shutil.which('codex-auth')
assert codex_auth, 'codex-auth is required'
home = root / 'codex'
home.mkdir()
fake_dir = root / 'fakebin'
fake_dir.mkdir()
fake = fake_dir / 'codex'
fake.write_text('''#!/usr/bin/env python3
import os,json,base64,pathlib
name=os.environ['TEST_LOGIN_NAME']
claims={'email':name+'@example.test','https://api.openai.com/auth':{'chatgpt_account_id':name,'chatgpt_user_id':'user-'+name,'chatgpt_plan_type':'plus'}}
payload=base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip('=')
auth={'tokens':{'account_id':name,'id_token':'test.'+payload+'.test','access_token':'','refresh_token':''},'OPENAI_API_KEY':None}
p=pathlib.Path(os.environ['CODEX_HOME']);p.mkdir(parents=True,exist_ok=True);(p/'auth.json').write_text(json.dumps(auth))
''')
fake.chmod(0o755)
env = dict(os.environ, HOME=str(root), CODEX_HOME=str(home),
    CODEX_STATUS_TEST_ROOT=str(root),
    XDG_CONFIG_HOME=str(root / 'config'), XDG_CACHE_HOME=str(root / 'cache'),
    XDG_DATA_HOME=str(root / 'data'), CODEX_LOGIN_BIN=str(fake),
    CODEX_AUTH_BIN=codex_auth, TEST_LOGIN_NAME='alpha',
    PATH=str(fake_dir) + ':' + os.environ.get('PATH', ''),
    CODEX_AUTH_SKIP_SERVICE_RECONCILE='1',
    CODEX_AUTH_DISABLE_BACKGROUND_ACCOUNT_NAME_REFRESH='1')

def run(command, extra=None):
    return subprocess.run(command, env=dict(env, **(extra or {})),
        capture_output=True, text=True, timeout=30)

def state():
    registry = json.loads((home / 'accounts' / 'registry.json').read_text())
    return registry, {a['chatgpt_account_id']: a for a in registry['accounts']}

def protected_hashes():
    paths = [home / 'auth.json', home / 'accounts' / 'registry.json']
    paths += sorted((home / 'accounts').glob('*.auth.json'))
    return {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}

def select_in_manager():
    master, slave = pty.openpty()
    process = subprocess.Popen([manager, 'menu'], env=env, stdin=slave,
        stdout=slave, stderr=slave, start_new_session=True)
    os.close(slave)
    output = b''
    try:
        for prompt, answer in [('[Enter] Exit:', 'a'), ('Instance number, name or ID:', '2'),
                               ('Account number:', '1'), ('Account switched and verified.', '')]:
            deadline = time.monotonic() + 15
            while prompt.encode() not in output:
                assert time.monotonic() < deadline, output.decode(errors='replace')
                if select.select([master], [], [], 0.1)[0]:
                    output += os.read(master, 65536)
            os.write(master, (answer + '\n').encode())
            output = b''
        assert process.wait(timeout=15) == 0
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        os.close(master)

try:
    assert run([codex_auth, 'config', 'api', 'disable']).returncode == 0
    assert run([codex_auth, 'login']).returncode == 0
    assert run([codex_auth, 'login'], {'TEST_LOGIN_NAME': 'beta'}).returncode == 0
    registry, by_id = state()
    alpha = by_id['alpha']
    beta = by_id['beta']
    assert registry['active_account_key'] == beta['account_key']
    before = protected_hashes()
    manager = str(repo / 'bin' / 'codex-instance')
    created = run([manager, 'create', 'rosetta', 'Rosetta'])
    assert created.returncode == 0, created.stderr
    migrated = run([manager, 'pool-migrate'])
    assert migrated.returncode == 0, migrated.stderr
    alpha_key = base64.urlsafe_b64encode(alpha['account_key'].encode()).decode().rstrip('=')
    missing_swap = run([manager, 'swap-key', 'rosetta', alpha_key])
    assert missing_swap.returncode != 0 and 'SWAP_TARGET_NOT_IN_USE' in missing_swap.stderr, missing_swap.stderr
    assert protected_hashes() == before
    print('PASS: real swap-key resolves holder and rejects an unoccupied account without mutation')
    blocked_key = base64.urlsafe_b64encode(beta['account_key'].encode()).decode().rstrip('=')
    blocked = run([manager, 'switch-key', 'rosetta', blocked_key])
    assert blocked.returncode != 0 and 'ACCOUNT_IN_USE_BY:Spadrig' in blocked.stderr, blocked.stderr
    b_home = root / 'data' / 'codex-status' / 'instances' / 'rosetta' / 'codex-home'
    status_lock = root / 'status.lock'
    switch_log = root / 'instance-switch.log'
    launched = run(['bash', '-c',
        'exec {status_lock_fd}>"$1"; setsid -f "$2" switch-key rosetta "$3" '
        '{status_lock_fd}>&- </dev/null >>"$4" 2>&1',
        'status-switch', str(status_lock), manager, alpha_key, str(switch_log)])
    assert launched.returncode == 0, launched.stderr
    deadline = time.monotonic() + 15
    switch_state = root / 'config' / 'codex-status' / 'account-pool' / 'switch-state.json'
    while not (switch_state.exists() and json.loads(switch_state.read_text())['phase'] == 'completed'):
        assert time.monotonic() < deadline, switch_log.read_text() if switch_log.exists() else 'no switch log'
        time.sleep(0.1)
    b_registry = json.loads((b_home / 'accounts' / 'registry.json').read_text())
    b_auth = json.loads((b_home / 'auth.json').read_text())
    assert b_registry['active_account_key'] == alpha['account_key']
    assert b_auth['tokens']['account_id'] == 'alpha'
    assert protected_hashes() == before
    pool = json.loads((root / 'config' / 'codex-status' / 'account-pool' / 'registry.json').read_text())
    assert len(pool['accounts']) == 2 and 'active_account_key' not in pool
    assert all(a['generation'] == 1 for a in pool['accounts'])
    print('PASS: detached status switch runs real codex-auth in B; A bytes unchanged')
    print('PASS: an account active in A is blocked for B')
    (b_home / 'auth.json').unlink()
    (b_home / 'accounts' / 'registry.json').unlink()
    for snapshot in (b_home / 'accounts').glob('*.auth.json'):
        snapshot.unlink()
    select_in_manager()
    assert json.loads((b_home / 'auth.json').read_text())['tokens']['account_id'] == 'alpha'
    assert json.loads((b_home / 'accounts' / 'registry.json').read_text())['active_account_key'] == alpha['account_key']
    assert protected_hashes() == before
    print('PASS: I → A accepts instance number 2 and provisions B without touching A')

    # A uses gamma; B uses alpha and holds an older, inactive beta copy.
    assert run([codex_auth, 'login'], {'TEST_LOGIN_NAME': 'gamma'}).returncode == 0
    registry, by_id = state()
    assert registry['active_account_key'] == by_id['gamma']['account_key']
    added = run(['node', '-e',
                 'const {addPoolAccount}=require(process.argv[1]); addPoolAccount(process.argv[2])',
                 str(repo / 'lib' / 'codex-account-pool.js'), by_id['gamma']['account_key']])
    assert added.returncode == 0, added.stderr
    beta_source = next(p for p in (home / 'accounts').glob('*.auth.json')
                       if json.loads(p.read_text())['tokens']['account_id'] == 'beta')
    b_env = dict(env, CODEX_HOME=str(b_home), HOME=str(b_home.parent),
                 XDG_CONFIG_HOME=str(b_home.parent / 'xdg-config'),
                 XDG_CACHE_HOME=str(b_home.parent / 'xdg-cache'))
    imported = subprocess.run([codex_auth, 'import', str(beta_source)], env=b_env,
                              capture_output=True, text=True, timeout=30)
    assert imported.returncode == 0, imported.stderr
    assert json.loads((b_home / 'accounts' / 'registry.json').read_text())['active_account_key'] == alpha['account_key']
    b_before = {str(p): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in [b_home / 'auth.json', b_home / 'accounts' / 'registry.json']}
    beta_auth = json.loads(beta_source.read_text())
    beta_auth['tokens']['access_token'] = 'synthetic-updated-generation'
    beta_source.write_text(json.dumps(beta_auth))
    update = run(['node', '-e',
                  'const {updateCredential}=require(process.argv[1]); '
                  'updateCredential(process.argv[2],process.argv[3],undefined,{verified:true})',
                  str(repo / 'lib' / 'codex-account-pool.js'), beta['account_key'], str(beta_source)])
    assert update.returncode == 0, update.stderr
    pool = json.loads((root / 'config' / 'codex-status' / 'account-pool' / 'registry.json').read_text())
    assert next(a for a in pool['accounts'] if a['accountKey'] == beta['account_key'])['generation'] == 2

    # Both the current account and target's local copy may lag the pool.
    # The switch must import the target directly, without applying current first.
    beta_auth['tokens']['access_token'] = 'synthetic-old-local-generation'
    beta_source.write_text(json.dumps(beta_auth))
    gamma_source = next(p for p in (home / 'accounts').glob('*.auth.json')
                        if json.loads(p.read_text())['tokens']['account_id'] == 'gamma')
    gamma_new = json.loads(gamma_source.read_text())
    gamma_new['tokens']['access_token'] = 'synthetic-new-gamma'
    gamma_update = root / 'gamma-update.auth.json'
    gamma_update.write_text(json.dumps(gamma_new))
    update = run(['node', '-e',
                  'const {updateCredential}=require(process.argv[1]); '
                  'updateCredential(process.argv[2],process.argv[3],undefined,{verified:true})',
                  str(repo / 'lib' / 'codex-account-pool.js'), by_id['gamma']['account_key'], str(gamma_update)])
    assert update.returncode == 0, update.stderr

    beta_key = base64.urlsafe_b64encode(beta['account_key'].encode()).decode().rstrip('=')
    available = run([manager, 'availability', 'default', beta_key])
    assert available.returncode == 0 and available.stdout.strip() == 'available', available.stderr
    fake_launcher = fake_dir / 'desktop-launcher'
    fake_launcher.write_text('#!/bin/sh\ntouch "$TEST_DESKTOP_MARKER"\n')
    fake_launcher.chmod(0o755)
    manager_shim = fake_dir / 'instance-manager'
    manager_shim.write_text('''#!/bin/sh
case "$1" in
  is-running) test -f "$TEST_DESKTOP_MARKER" ;;
  stop) rm -f "$TEST_DESKTOP_MARKER" ;;
  *) exec "$TEST_REAL_INSTANCE_MANAGER" "$@" ;;
esac
''')
    manager_shim.chmod(0o755)
    config = root / 'config' / 'codex-account-switcher'
    config.mkdir(parents=True, exist_ok=True)
    settings = {'CODEX_HOME': str(home), 'NODE_BIN_DIR': str(pathlib.Path(shutil.which('node')).parent),
                'CODEX_AUTH_BIN': codex_auth, 'ACCOUNT_STATE_CHECKER': str(repo / 'bin' / 'codex-account-state'),
                'ACCOUNT_SWITCH_CORE': str(repo / 'bin' / 'codex-account-switch-core'),
                'CONTINUATION_DRAFTS': str(root / 'no-continuation'),
                'USAGE_REFRESHER': '/bin/true', 'CHATGPT_LAUNCHER': str(fake_launcher)}
    (config / 'accounts.conf').write_text(''.join(k + '=' + shlex.quote(v) + '\n'
                                                 for k, v in settings.items()))
    default_switch = run([manager, 'switch-key', 'default', beta_key], {
        'CODEX_INSTANCE_MANAGER': str(manager_shim),
        'TEST_REAL_INSTANCE_MANAGER': manager,
        'TEST_DESKTOP_MARKER': str(root / 'fake-desktop-running'),
    })
    assert default_switch.returncode == 0, default_switch.stderr
    assert state()[0]['active_account_key'] == beta['account_key']
    assert json.loads((home / 'auth.json').read_text())['tokens']['account_id'] == 'beta'
    assert json.loads((home / 'auth.json').read_text())['tokens']['access_token'] == 'synthetic-updated-generation'
    assert json.loads((b_home / 'accounts' / 'registry.json').read_text())['active_account_key'] == alpha['account_key']
    assert {str(p): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in [b_home / 'auth.json', b_home / 'accounts' / 'registry.json']} == b_before
    blocked = run([manager, 'availability', 'rosetta', beta_key])
    assert blocked.stdout.strip() == 'in-use:Spadrig'
    print('PASS: default gamma → beta uses the manager switch path despite B stale inactive beta; B unchanged')

    # Reverse direction: A keeps an old inactive alpha snapshot while B changes
    # from beta to the newest verified alpha generation.
    gamma_key = base64.urlsafe_b64encode(by_id['gamma']['account_key'].encode()).decode().rstrip('=')
    to_gamma = run([manager, 'switch-key', 'default', gamma_key], {
        'CODEX_INSTANCE_MANAGER': str(manager_shim),
        'TEST_REAL_INSTANCE_MANAGER': manager,
        'TEST_DESKTOP_MARKER': str(root / 'fake-desktop-running'),
    })
    assert to_gamma.returncode == 0, to_gamma.stderr
    to_beta = run([manager, 'switch-key', 'rosetta', beta_key])
    assert to_beta.returncode == 0, to_beta.stderr
    assert state()[0]['active_account_key'] == by_id['gamma']['account_key']
    assert json.loads((b_home / 'accounts' / 'registry.json').read_text())['active_account_key'] == beta['account_key']
    alpha_source = next(p for p in (home / 'accounts').glob('*.auth.json')
                        if json.loads(p.read_text())['tokens']['account_id'] == 'alpha')
    alpha_new = json.loads(alpha_source.read_text())
    alpha_new['tokens']['access_token'] = 'synthetic-new-alpha'
    alpha_update = root / 'alpha-update.auth.json'
    alpha_update.write_text(json.dumps(alpha_new))
    update = run(['node', '-e',
                  'const {updateCredential}=require(process.argv[1]); '
                  'updateCredential(process.argv[2],process.argv[3],undefined,{verified:true})',
                  str(repo / 'lib' / 'codex-account-pool.js'), alpha['account_key'], str(alpha_update)])
    assert update.returncode == 0, update.stderr
    a_before = protected_hashes()
    available = run([manager, 'availability', 'rosetta', alpha_key])
    assert available.returncode == 0 and available.stdout.strip() == 'available', available.stderr
    to_alpha = run([manager, 'switch-key', 'rosetta', alpha_key])
    assert to_alpha.returncode == 0, to_alpha.stderr
    assert protected_hashes() == a_before
    assert json.loads((b_home / 'auth.json').read_text())['tokens']['access_token'] == 'synthetic-new-alpha'
    assert json.loads((b_home / 'accounts' / 'registry.json').read_text())['active_account_key'] == alpha['account_key']
    blocked = run([manager, 'availability', 'rosetta', gamma_key])
    assert blocked.returncode == 0 and blocked.stdout.strip() == 'in-use:Spadrig', blocked.stderr
    print('PASS: B beta → alpha imports newest pool generation despite A stale inactive alpha; A unchanged')

    swapped = run(['node', '-e',
                   'const {swapAccounts}=require(process.argv[1]); '
                   'swapAccounts("default","rosetta",undefined,process.env,'
                   '{processSnapshot:[],verify:async()=>true})'
                   '.then(()=>process.stdout.write("swapped\\n"))'
                   '.catch(error=>{console.error(error.message);process.exitCode=1})',
                   str(repo / 'lib' / 'codex-account-pool.js')])
    assert swapped.returncode == 0, swapped.stderr
    assert state()[0]['active_account_key'] == alpha['account_key']
    assert json.loads((home / 'auth.json').read_text())['tokens']['account_id'] == 'alpha'
    assert json.loads((b_home / 'accounts' / 'registry.json').read_text())['active_account_key'] == by_id['gamma']['account_key']
    assert json.loads((b_home / 'auth.json').read_text())['tokens']['account_id'] == 'gamma'
    print('PASS: real codex-auth imports and verifies both halves of an isolated swap')
finally:
    shutil.rmtree(root)
