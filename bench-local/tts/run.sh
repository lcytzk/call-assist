#!/bin/sh
# usage: run.sh setup | aivis | say | irodori | qwen | page | all
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="$HERE/../data/tts"
export HF_HOME="$DATA/hf" HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=30 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$HERE"
PY="$DATA/venv-mlx/bin/python"
IRODORI_CAPTION="落ち着いた丁寧な大人の女性の声。電話で話すような自然な話し方。"
fetch() { "$PY" -c "from huggingface_hub import snapshot_download as d; d('$1')"; }
mlx() { HF_HUB_OFFLINE=1 "$PY" "$HERE/run_mlx.py" "$@"; }
case "$1" in
  setup)
    mkdir -p "$DATA"
    [ -x "$DATA/venv-mlx/bin/python" ] || uv venv -p 3.12 "$DATA/venv-mlx"
    VIRTUAL_ENV="$DATA/venv-mlx" uv pip install -r "$HERE/requirements.txt"
    [ -x "$DATA/venv-aivis/bin/python" ] || uv venv -p 3.12 "$DATA/venv-aivis"
    VIRTUAL_ENV="$DATA/venv-aivis" uv pip install psutil
    if [ ! -x "$DATA/aivis/macOS-arm64/run" ]; then
      mkdir -p "$DATA/aivis-dl"
      gh release download 1.3.1 -R Aivis-Project/AivisSpeech-Engine -p 'AivisSpeech-Engine-macOS-arm64-1.3.1.7z.001' -D "$DATA/aivis-dl" --clobber
      7zz x -y -o"$DATA/aivis" "$DATA/aivis-dl/AivisSpeech-Engine-macOS-arm64-1.3.1.7z.001"
      chmod +x "$DATA/aivis/macOS-arm64/run"
    fi
    for r in mlx-community/Irodori-TTS-600M-v3-VoiceDesign-8bit mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit; do fetch $r; done ;;
  aivis) "$DATA/venv-aivis/bin/python" "$HERE/run_aivis.py" ;;
  say) "$DATA/venv-aivis/bin/python" "$HERE/run_say.py" ;;
  irodori)
    mlx irodori-600m-v3-vd-8bit mlx-community/Irodori-TTS-600M-v3-VoiceDesign-8bit "{\"caption\":\"$IRODORI_CAPTION\",\"num_steps\":8}" ;;
  qwen)
    mlx qwen3tts-0.6b-cv-8bit mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit '{"voice":"Ono_Anna","lang_code":"japanese","max_tokens":500}'
    mlx qwen3tts-1.7b-cv-8bit mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit '{"voice":"Ono_Anna","lang_code":"japanese","max_tokens":500}' ;;
  page) "$DATA/venv-aivis/bin/python" "$HERE/make_page.py" ;;
  all) "$0" aivis; "$0" say; "$0" irodori; "$0" qwen; "$0" page ;;
esac
