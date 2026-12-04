MODELS = {
    "qwen3-asr-1.7b-8bit": {
        "repo": "mlx-community/Qwen3-ASR-1.7B-8bit",
        "revision": "a8379a2e2f9e313c9292cdf1af4055ab56d50d55",
    },
    "whisper-large-v3-turbo": {
        "repo": "mlx-community/whisper-large-v3-turbo",
        "revision": "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb",
    },
    "voxtral-mini-4b-realtime-4bit": {
        "repo": "mlx-community/Voxtral-Mini-4B-Realtime-2602-4bit",
        "revision": "fdebf7b2af834a1db4b8a3c99ab7480b333adf9e",
    },
    "sensevoice-small": {
        "repo": "mlx-community/SenseVoiceSmall",
        "revision": "8ddd966bd96243cff196422f81f0c5d955814792",
    },
}
# same weights in a second runtime, the only one here with incremental audio input for Qwen
MODELS["qwen3-asr-1.7b-8bit-mlxq3"] = MODELS["qwen3-asr-1.7b-8bit"]
