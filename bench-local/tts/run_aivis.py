"""AivisSpeech Engine (VOICEVOX-compatible HTTP API) on localhost. usage: run_aivis.py [speaker_id_or_name_filter]"""
import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request

import common

ENGINE = common.DATA / "aivis" / "macOS-arm64" / "run"
PORT = 10101
BASE = f"http://127.0.0.1:{PORT}"


def get(path):
    return json.load(urllib.request.urlopen(BASE + path, timeout=120))


def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=body, method="POST", headers={"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=120).read()


def main():
    t0 = time.perf_counter()
    log = open(common.DATA / "aivis.log", "w")
    proc = subprocess.Popen([str(ENGINE), "--host", "127.0.0.1", "--port", str(PORT), "--cors_policy_mode", "all"], stdout=log, stderr=log)
    while True:
        try:
            get("/version")
            break
        except Exception:
            if proc.poll() is not None:
                sys.exit("engine exited")
            time.sleep(0.2)
    speakers = get("/speakers")
    print(json.dumps(speakers, ensure_ascii=False)[:800])
    try:
        styles = []
        for sp in speakers:
            for st in sp["styles"]:
                styles.append((sp["name"], st["name"], st["id"]))
        wanted = [x for x in styles if x[1] == "ノーマル"][:2]
        engine_ready = time.perf_counter() - t0
        for name, style, sid in wanted:
            def synth(text, path):
                q = post(f"/audio_query?speaker={sid}&text={urllib.parse.quote(text)}")
                path.write_bytes(post(f"/synthesis?speaker={sid}", q))

            tc = time.perf_counter()
            synth(common.SENTENCES[0]["text"], common.DATA / "_cold.wav")
            (common.DATA / "_cold.wav").unlink()
            model_load = time.perf_counter() - tc
            model = f"aivis-{name}-{style}".replace(" ", "")
            common.run_bench(model, synth, engine_ready + model_load, pid=proc.pid, extra={"speaker": [name, style, sid], "engine_ready_s": engine_ready, "first_synthesis_s": model_load})
    finally:
        proc.terminate()


main()
