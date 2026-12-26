# sh all.sh <tag>: the three dumps with the current code, then the diff against base-*
for f in repo fan1 fan2; do case $f in repo) D="../../tests/sheets ../../tests/sheets/heldout ../../tests/sheets/high";; fan1) D=../fanmade-stress/sheets;; fan2) D=../fanmade-stress/sheets2;; esac
OUTJSON=p-$f.json node sum.js $1-$f.txt $D >/dev/null; done
for f in repo fan1 fan2; do diff ${2:-base}-$f.txt $1-$f.txt; done
