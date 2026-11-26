param(
  [string]$ModelFile = "jev-ontology-q4_k_m.gguf",
  [int]$Port = 8089,
  [int]$ContextSize = 2048,
  [int]$Threads = 4
)

$RepoRoot = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$ModelsDir = Join-Path $RepoRoot "ml\jev\models"
$FullModelPath = Join-Path $ModelsDir $ModelFile

if (-not (Test-Path $FullModelPath)) {
  Write-Error "GGUF model not found at $FullModelPath. Run merge_and_export_gguf.sh first (or copy a base Qwen3-1.7B Q4_K_M GGUF there)."
  exit 1
}

Write-Host "Starting llama.cpp CPU server on http://127.0.0.1:$Port (ctx=$ContextSize, threads=$Threads)..."
docker run --rm -it `
  -p "127.0.0.1:${Port}:8080" `
  -v "${ModelsDir}:/models:ro" `
  ghcr.io/ggml-org/llama.cpp:server `
  -m "/models/$ModelFile" `
  -c $ContextSize `
  --threads $Threads `
  --host 0.0.0.0 `
  --port 8080
