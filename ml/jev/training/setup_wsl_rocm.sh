#!/usr/bin/env bash
set -euo pipefail

# Setup AMD RX 7900 XTX (gfx1100) WSL2 ROCm 7.2 PyTorch bf16 LoRA environment using
# AMD's official open-source rocdxg-roct v1.2.2 (/opt/rocm/lib/librocdxg.so.1.2.2).
# Usage:
#   wsl -d Ubuntu -u root -- bash /mnt/c/Users/cedri/Documents/github/kg-workbench/ml/jev/training/setup_wsl_rocm.sh

VENV_DIR="${VENV_DIR:-/root/venvs/jev-rocm}"
ROCDXG_DEB_URL="${ROCDXG_DEB_URL:-https://github.com/ROCm/librocdxg/releases/download/v1.2.2/rocdxg-roct_1.2.2_amd64.deb}"
ROCM_INDEX_URL="${ROCM_INDEX_URL:-https://download.pytorch.org/whl/rocm7.2}"

export DEBIAN_FRONTEND=noninteractive

echo "[1/5] Ensuring prerequisite tools..."
if ! command -v curl >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq wget curl ca-certificates git
fi

echo "[2/5] Installing official rocdxg-roct 1.2.2..."
rm -rf /opt/rocm-wsl /opt/rocm-dxg
curl -sL "${ROCDXG_DEB_URL}" -o /tmp/rocdxg-roct.deb
dpkg -i /tmp/rocdxg-roct.deb
rm -f /tmp/rocdxg-roct.deb
ldconfig

if ! command -v uv >/dev/null 2>&1; then
  export PATH="${HOME}/.local/bin:${PATH}"
fi
if ! command -v uv >/dev/null 2>&1; then
  echo "[3/5] Installing uv..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="${HOME}/.local/bin:${PATH}"
fi

echo "[3/5] Ensuring Linux ext4 Python 3.12 venv at ${VENV_DIR}..."
mkdir -p "$(dirname "${VENV_DIR}")"
uv venv "${VENV_DIR}" --python 3.12 --allow-existing

echo "[4/5] Installing native PyTorch ROCm (${ROCM_INDEX_URL}) and HF LoRA stack..."
uv pip install --python "${VENV_DIR}/bin/python" --index-url "${ROCM_INDEX_URL}" torch torchvision
uv pip install --python "${VENV_DIR}/bin/python" \
  "transformers>=4.51.0" \
  "peft>=0.15.0" \
  "datasets>=3.3.0" \
  "accelerate>=1.5.0" \
  "safetensors>=0.5.0" \
  "sentencepiece>=0.2.0" \
  "protobuf>=5.29.0" \
  "pyyaml>=6.0.2"

echo "[5/5] Verifying AMD ROCm GPU + bf16 matmul..."
export HSA_ENABLE_DXG_DETECTION=1
export ROCPROFILER_REGISTER_ENABLED=0
export LD_LIBRARY_PATH="/usr/lib/wsl/lib:/opt/rocm/lib:${LD_LIBRARY_PATH:-}"

"${VENV_DIR}/bin/python" -u - <<'PY'
import torch
print("torch:", torch.__version__)
print("hip:", getattr(torch.version, "hip", None))
avail = torch.cuda.is_available()
print("cuda/rocm available:", avail)
if not avail:
    raise SystemExit("ERROR: torch.cuda.is_available() is False")
count = torch.cuda.device_count()
print("device_count:", count)
best_idx = 0
for i in range(count):
    props = torch.cuda.get_device_properties(i)
    arch = getattr(props, "gcnArchName", "unknown")
    print(f"  [{i}] {props.name} | {round(props.total_memory / (1024**3), 2)} GB | arch={arch}")
    if "gfx1100" in arch or "7900" in props.name:
        best_idx = i
a = torch.randn((256, 256), device=f"cuda:{best_idx}", dtype=torch.bfloat16)
b = torch.randn((256, 256), device=f"cuda:{best_idx}", dtype=torch.bfloat16)
c = a @ b
print(f"bf16 matmul ok on cuda:{best_idx}:", c.shape, c.sum().item())
PY
