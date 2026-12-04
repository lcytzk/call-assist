import sys

from huggingface_hub import snapshot_download

from models import MODELS

for name in sys.argv[1:] or MODELS:
    spec = MODELS[name]
    print(name, snapshot_download(spec["repo"], revision=spec["revision"]), flush=True)
