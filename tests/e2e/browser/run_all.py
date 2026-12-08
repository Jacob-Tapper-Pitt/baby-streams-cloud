#!/usr/bin/env python3
# Runs every browser suite with the settings its header names (E2E_…=…), a
# slice at a time: run_all.py 0 4  →  suites 0..3. One line each, also to /tmp/all.txt.
import os, re, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__))
suites = sorted(f for f in os.listdir(here) if f.endswith('_e2e.py'))
ARGS = {'sync_e2e.py': ['150', '100'], 'features_e2e.py': ['80', '40'], 'chat_e2e.py': ['80', '40']}
a, b = (int(sys.argv[1]), int(sys.argv[2])) if len(sys.argv) > 2 else (0, len(suites))
for name in suites[a:b]:
    head = ''.join(open(os.path.join(here, name), encoding='utf-8').readlines()[:4])
    env = dict(os.environ)
    for k, v in re.findall(r'(E2E_[A-Z_]+)=([^\s,;)]+)', head):
        if k == 'E2E_FAKE_LLM_BAD': continue  # a second run of its suite, not the first
        env[k] = v.rstrip('.')
    if name == 'chat_e2e.py': env['E2E_VOICE_GRACE_MS'] = '500'
    try:
        out = subprocess.run([os.path.join(here, 'run.sh'), name] + ARGS.get(name, []), env=env, capture_output=True, text=True, timeout=150).stdout
    except subprocess.TimeoutExpired:
        out = 'TIMEOUT'
    summary = (re.findall(r'\d+/\d+ passed', out) or ['(no summary)'])[-1]
    fails = '; '.join(l[:110] for l in out.splitlines() if l.startswith('FAIL'))[:240]
    tb = (' TRACEBACK ' + [l for l in out.splitlines() if 'Error' in l][-1][:120]) if 'Traceback' in out else ''
    line = f"{name}: {summary} {fails}{tb}"
    print(line, flush=True)
    open('/tmp/all.txt', 'a').write(line + '\n')
