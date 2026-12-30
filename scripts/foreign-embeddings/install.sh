#!/bin/bash
# Install to a fresh directory. Keep the existing release intact on upgrades.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
destination="${1:-$HOME/srv/world-press-radar/foreign-embeddings}"
if [[ -e "$destination" || -L "$destination" ]]; then
  echo "Choose a fresh destination. An existing install will not be overwritten." >&2
  exit 1
fi
command -v uv >/dev/null
mkdir -p "$(dirname "$destination")"
mkdir "$destination"
uv venv --python 3.12 "$destination/venv"
uv pip install --only-binary=:all: --python "$destination/venv/bin/python" \
  'onnxruntime==1.23.2' 'tokenizers==0.22.1' 'numpy==2.3.5'

base='https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900'
for resource in onnx/model_quantized.onnx tokenizer.json; do
  curl -fsSL --proto '=https' --connect-timeout 10 --max-time 300 --retry 2 \
    "$base/$resource" -o "$destination/${resource##*/}"
done
(
  cd "$destination"
  shasum -a 256 -c <<'HASHES'
66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc  model_quantized.onnx
b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441  tokenizer.json
HASHES
)
cp service.py run.sh "$destination/"
"$destination/venv/bin/python" -B test_service.py "$destination"
echo "Start with $destination/run.sh"
