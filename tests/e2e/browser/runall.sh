#!/bin/bash
# Runs several browser suites one after another and prints one line each:
#   tests/e2e/browser/runall.sh "ENV=1 ENV2=x|suite.py|latency jitter" "|other_e2e.py|" ...
# Results also go to /tmp/all.txt. Keep a call under ~4 suites when a tool
# limits a single command to 300 s.
cd "$(dirname "$0")/../../.."
for spec in "$@"; do
  IFS='|' read -r envs suite args <<< "$spec"
  out=$(env $envs timeout 140 ./tests/e2e/browser/run.sh $suite $args 2>&1)
  sum=$(echo "$out" | grep -E "[0-9]+/[0-9]+ passed" | tail -1)
  fails=$(echo "$out" | grep -E "^FAIL" | head -2 | cut -c1-110 | tr '\n' ';')
  tb=$(echo "$out" | grep -q Traceback && echo "TRACEBACK: $(echo "$out" | grep -E "Error" | tail -1 | cut -c1-100)")
  [ -z "$sum" ] && sum="(no summary)"
  echo "$suite: $sum $fails $tb" | tee -a /tmp/all.txt
done
