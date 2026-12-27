#!/bin/sh
set -eu
cd "$(dirname "$0")"
active=$(python3 -B backend.py --running)
if [ -n "$active" ]; then
  if [ -x .venv/bin/python ] && [ -f dist/index.html ]; then
    exec .venv/bin/python -B backend.py
  fi
  echo "Серия $active активна. Подготовка панели доступна после окончания измерений." >&2
  exit 1
fi
if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv
fi
if ! .venv/bin/python -c 'import jsonschema, yaml' 2>/dev/null; then
  .venv/bin/python -m pip install 'jsonschema>=4.18,<5' 'PyYAML>=6,<7'
fi
if [ ! -x node_modules/.bin/vite ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci
fi
if [ ! -f dist/index.html ] || [ -n "$(find . -type d \( -name .venv -o -name node_modules -o -name dist -o -name __pycache__ \) -prune -o -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.css' -o -name '*.html' -o -name '*.json' \) -newer dist/index.html -print -quit)" ]; then
  npm run build
fi
exec .venv/bin/python -B backend.py
