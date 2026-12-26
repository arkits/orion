#!/bin/bash
cd "$(dirname "$0")"
/Applications/Blender.app/Contents/MacOS/Blender -b --python-exit-code 1 --python build.py -- "$@" > build.log 2>&1 || { tail -25 build.log; exit 1; }
grep STATS build.log
