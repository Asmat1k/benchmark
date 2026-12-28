#!/bin/sh
set -eu
cd "$(dirname "$0")/../dashboard"
active=$(python3 -B server/backend.py --running)
if [ -n "$active" ]; then
  if [ -x .venv/bin/python ] && [ -f client/dist/index.html ]; then
    exec .venv/bin/python -B server/backend.py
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
if [ ! -x client/node_modules/.bin/vite ] || [ client/package-lock.json -nt client/node_modules/.package-lock.json ]; then
  npm --prefix client ci
fi
if [ ! -f client/dist/index.html ] || [ -n "$(find client -type d \( -name .venv -o -name node_modules -o -name dist -o -name __pycache__ \) -prune -o -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.css' -o -name '*.html' -o -name '*.json' \) -newer client/dist/index.html -print -quit)" ]; then
  npm --prefix client run build
fi
exec .venv/bin/python -B server/backend.py
