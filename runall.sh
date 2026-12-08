#!/bin/bash
# Lance toutes les suites l'une après l'autre (elles partagent page2.html : jamais en parallèle)
cd "$(dirname "$0")"
mkdir -p logs
: > logs/v15-all.txt
for t in test9 test2 test3 test4 test5 test6 test7 test8; do
  [ -f $t.js ] || { echo "$t absent" >> logs/v15-all.txt; continue; }
  s=$(date +%s)
  timeout 900 node $t.js > logs/v15-$t.txt 2>&1; code=$?
  e=$(date +%s)
  echo "$t exit=$code $((e-s))s | $(tail -n 1 logs/v15-$t.txt | cut -c1-150)" >> logs/v15-all.txt
done
echo FIN >> logs/v15-all.txt
