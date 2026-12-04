import ctypes
import os
import re
import subprocess
import time

import psutil


def peak_footprint_bytes(pid=None):
    """macOS lifetime peak phys_footprint: includes Metal allocations, unlike RSS."""
    buf = (ctypes.c_uint64 * 64)()
    libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
    if libproc.proc_pid_rusage(pid or os.getpid(), 4, ctypes.byref(buf)) != 0:
        return None
    uuid_words, index_of_lifetime_max = 2, 28
    return buf[uuid_words + index_of_lifetime_max]


def gpu_utilization():
    out = subprocess.run(
        ["ioreg", "-r", "-d", "1", "-c", "IOAccelerator"], capture_output=True, text=True
    ).stdout
    m = re.search(r'"Device Utilization %"=(\d+)', out)
    return int(m.group(1)) if m else None


def load_snapshot(samples=3):
    procs = [p for p in psutil.process_iter() if p.pid != os.getpid()]
    for p in procs:
        try:
            p.cpu_percent()
        except psutil.Error:
            pass
    gpu = []
    for _ in range(samples):
        time.sleep(1)
        gpu.append(gpu_utilization())
    usage = []
    for p in procs:
        try:
            usage.append((p.cpu_percent(), p.pid, p.name()))
        except psutil.Error:
            pass
    return {
        "gpu_device_utilization_pct": gpu,
        "loadavg": list(os.getloadavg()),
        "memory_available_gb": round(psutil.virtual_memory().available / 1e9, 2),
        "swap_used_gb": round(psutil.swap_memory().used / 1e9, 2),
        "top_cpu": [
            {"pid": pid, "name": name, "cpu_pct": cpu}
            for cpu, pid, name in sorted(usage, reverse=True)[:5]
        ],
    }
