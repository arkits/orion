cd "$(dirname "$0")"
/Applications/Blender.app/Contents/MacOS/Blender -b -t 5 --python-exit-code 1 --python build.py -- "$@" > review.log 2>&1
tail -15 review.log
