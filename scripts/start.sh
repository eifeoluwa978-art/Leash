#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm install
npm --prefix dashboard install
npm --prefix dashboard run build
npm run demo
