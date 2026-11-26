#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JEV_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
MODELS_DIR="${JEV_DIR}/models"
MODEL_FILE="${MODEL_FILE:-jev-ontology-q4_k_m.gguf}"
PORT="${PORT:-8089}"
CTX="${CTX:-2048}"
THREADS="${THREADS:-4}"

if [[ ! -f "${MODELS_DIR}/${MODEL_FILE}" ]]; then
  echo "ERROR: ${MODELS_DIR}/${MODEL_FILE} not found."
  exit 1
fi

docker run --rm -it \
  -p "127.0.0.1:${PORT}:8080" \
  -v "${MODELS_DIR}:/models:ro" \
  ghcr.io/ggml-org/llama.cpp:server \
  -m "/models/${MODEL_FILE}" \
  -c "${CTX}" \
  --threads "${THREADS}" \
  --host 0.0.0.0 \
  --port 8080
