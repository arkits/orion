set -e
export PYTHONDONTWRITEBYTECODE=1
cd "$(dirname "$0")"/../..
for id in "$@"; do
 dir=world
 [[ $id == raider* ]] && dir=raider
 log=art/$dir/renders/$id.log
 /Applications/Blender.app/Contents/MacOS/Blender -b -t 5 --python-exit-code 1 --python art/$dir/$id.py > "$log" 2>&1 || { tail -24 "$log"; exit 1; }
 node tools/validate-model.mjs public/models/$id || true
 rm "$log"
done
