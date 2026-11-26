#!/usr/bin/env bash
set -euo pipefail

# Merge LoRA adapter and quantize to Q4_K_M GGUF for <4GB CPU inference.
# Supports either local llama.cpp binaries OR Docker image ghcr.io/ggml-org/llama.cpp:full.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JEV_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
VENV_PY="${JEV_DIR}/.venv-rocm/bin/python"
MERGED_DIR="${JEV_DIR}/artifacts/merged_hf"
MODELS_DIR="${JEV_DIR}/models"
F16_GGUF="${MODELS_DIR}/jev-ontology-f16.gguf"
Q4_GGUF="${MODELS_DIR}/jev-ontology-q4_k_m.gguf"
QUANT_TYPE="${QUANT_TYPE:-Q4_K_M}"

mkdir -p "${MODELS_DIR}"

if [[ -x "${VENV_PY}" ]]; then
  "${VENV_PY}" "${SCRIPT_DIR}/merge_lora.py"
else
  python3 "${SCRIPT_DIR}/merge_lora.py"
fi

if command -v convert_hf_to_gguf.py >/dev/null 2>&1 && command -v llama-quantize >/dev/null 2>&1; then
  echo "Using local llama.cpp tools..."
  convert_hf_to_gguf.py "${MERGED_DIR}" --outfile "${F16_GGUF}" --outtype f16
  llama-quantize "${F16_GGUF}" "${Q4_GGUF}" "${QUANT_TYPE}"
elif command -v docker >/dev/null 2>&1; then
  echo "Using Docker ghcr.io/ggml-org/llama.cpp:full for GGUF conversion + quantization..."
  docker run --rm \
    -v "${JEV_DIR}/artifacts:/artifacts" \
    -v "${MODELS_DIR}:/models" \
    --entrypoint /bin/bash \
    ghcr.io/ggml-org/llama.cpp:full \
    -c "python3 /app/convert_hf_to_gguf.py /artifacts/merged_hf --outfile /models/jev-ontology-f16.gguf --outtype f16 && /app/llama-quantize /models/jev-ontology-f16.gguf /models/jev-ontology-q4_k_m.gguf ${QUANT_TYPE}"
else
  echo "ERROR: Neither local llama.cpp tools nor Docker found."
  exit 1
fi

rm -f "${F16_GGUF}"
echo "GGUF ready: ${Q4_GGUF}"
