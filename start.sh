#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ não encontrado. Instale Node.js e tente novamente." >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "npm não encontrado. Reinstale Node.js (que inclui npm) e tente novamente." >&2
  exit 1
fi
node_major="$(node -p "Number(process.versions.node.split('.')[0])")"
if (( node_major < 20 )); then
  echo "Versão de Node.js não suportada: $(node --version). Instale Node.js 20 LTS ou mais recente." >&2
  exit 1
fi
if [[ ! -f client/index.html ]]; then
  echo "Interface compilada não encontrada em client/. Extraia a pasta 02-compilado-pronto inteira." >&2
  exit 1
fi
if [[ ! -f node_modules/express/package.json || ! -f node_modules/dotenv/package.json ]]; then
  echo "Instalando dependências de produção (somente na primeira execução)…"
  npm ci --omit=dev
fi
printf '\nItsuki AI iniciando. Quando aparecer a mensagem de API pronta, abra http://localhost:%s\n\n' "${PORT:-3001}"
exec npm start
