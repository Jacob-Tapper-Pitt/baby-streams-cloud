#!/usr/bin/env node
// Runs the unit tests with their own temporary folder (TMPDIR), removed at
// the end: tests make many temporary folders, and leaving them filled the
// test machine's disk (D-177).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tests-'));
const files = fs.readdirSync(path.join(__dirname, '..', 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('tests', f));
const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', ...process.argv.slice(2), ...files], { stdio: 'inherit', cwd: path.join(__dirname, '..'), env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } });
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(r.status === null ? 1 : r.status);
