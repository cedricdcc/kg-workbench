param(
  [string]$BaseWheelUrl = "https://repo.radeon.com/rocm/windows/rocm-rel-7.2.1"
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$VenvDir = Join-Path $RepoRoot "ml\jev\.venv-rocm"

# Verify official Python 3.12 is available via py launcher
$py312Path = py -3.12 -c "import sys; print(sys.executable)" 2>&1
if ($LASTEXITCODE -ne 0) {
  throw "Python 3.12 not found via 'py -3.12'. Install Python.Python.3.12 first."
}
Write-Host "Using signed Python 3.12: $py312Path"

if (-not (Test-Path (Join-Path $VenvDir "Scripts\python.exe"))) {
  Write-Host "Creating Python 3.12 venv at $VenvDir..."
  py -3.12 -m venv $VenvDir
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to create Python 3.12 venv"
  }
}

$VenvPy = Join-Path $VenvDir "Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
  throw "Expected venv python at $VenvPy"
}

Write-Host "Installing official AMD ROCm 7.2.1 Windows wheels..."
$RocmWheels = @(
  "$BaseWheelUrl/rocm-7.2.1.tar.gz",
  "$BaseWheelUrl/rocm_sdk_core-7.2.1-py3-none-win_amd64.whl",
  "$BaseWheelUrl/rocm_sdk_devel-7.2.1-py3-none-win_amd64.whl",
  "$BaseWheelUrl/rocm_sdk_libraries_custom-7.2.1-py3-none-win_amd64.whl",
  "$BaseWheelUrl/torch-2.9.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl",
  "$BaseWheelUrl/torchvision-0.24.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl"
)

python -m uv pip install --python $VenvPy --no-cache @RocmWheels
if ($LASTEXITCODE -ne 0) {
  throw "Failed to install AMD ROCm 7.2.1 wheels"
}

Write-Host "Installing Hugging Face LoRA training packages..."
python -m uv pip install --python $VenvPy `
  "transformers>=4.51.0" `
  "peft>=0.15.0" `
  "datasets>=3.3.0" `
  "accelerate>=1.5.0" `
  "safetensors>=0.5.0" `
  "sentencepiece>=0.2.0" `
  "protobuf>=5.29.0" `
  "pyyaml>=6.0.2"
if ($LASTEXITCODE -ne 0) {
  throw "Failed to install Hugging Face training packages"
}

Write-Host "Verifying AMD ROCm GPU & bfloat16 matmul..."
& $VenvPy -c @"
import torch
print('torch:', torch.__version__)
print('hip:', getattr(torch.version, 'hip', None))
print('cuda/rocm available:', torch.cuda.is_available())
if not torch.cuda.is_available():
    raise SystemExit('ERROR: torch.cuda.is_available() is False on Windows ROCm.')
print('device:', torch.cuda.get_device_name(0))
print('vram GB:', round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 2))
a = torch.randn((256, 256), device='cuda', dtype=torch.bfloat16)
b = torch.randn((256, 256), device='cuda', dtype=torch.bfloat16)
c = a @ b
print('bf16 matmul ok:', c.shape, c.dtype)
"@

if ($LASTEXITCODE -ne 0) {
  throw "ROCm GPU verification failed."
}

Write-Host "Windows AMD ROCm 7.2.1 environment ready at $VenvDir"
