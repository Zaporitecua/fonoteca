"""Conversión de los formatos que el navegador no reproduce.

MP3, FLAC, OGG/Opus, AAC/M4A y WAV se mandan tal cual (con soporte de Range para poder
adelantar). Lo demás (WMA, APE, WavPack, ALAC, AIFF, DSD, TTA, Musepack, AC3...) se
convierte con ffmpeg una sola vez y se guarda en DATA_DIR/cache:

- lo que viene sin pérdida se convierte a FLAC (sigue sin pérdida),
- lo que ya venía con pérdida se convierte a MP3 VBR V0 (~245 kbps) para no inflarlo.

La caché se recorta sola cuando pasa de TRANSCODE_CACHE_MB.
"""
import logging
import os
import subprocess
import threading
import time

from i18n import Msg
from library import LOSSLESS, NATIVE_CODECS, NATIVE_EXT

log = logging.getLogger("fonoteca.media")

MIME = {
    ".mp3": "audio/mpeg", ".flac": "audio/flac", ".fla": "audio/flac", ".ogg": "audio/ogg",
    ".oga": "audio/ogg", ".opus": "audio/ogg", ".spx": "audio/ogg", ".m4a": "audio/mp4",
    ".m4b": "audio/mp4", ".aac": "audio/aac", ".adts": "audio/aac", ".wav": "audio/wav",
    ".wave": "audio/wav", ".webm": "audio/webm", ".weba": "audio/webm",
    ".mka": "audio/x-matroska",
}


def needs_transcode(row):
    return not (row["ext"] in NATIVE_EXT and row["codec"] in NATIVE_CODECS)


def target_for(row):
    return "flac" if row["codec"] in LOSSLESS else "mp3"


class Transcoder:
    def __init__(self, data_dir, max_mb=2048, jobs=2):
        self.dir = os.path.join(data_dir, "cache")
        os.makedirs(self.dir, exist_ok=True)
        for f in os.listdir(self.dir):  # restos de una conversión interrumpida
            if f.endswith(".part"):
                try:
                    os.remove(os.path.join(self.dir, f))
                except OSError:
                    pass
        self.max_bytes = max(64, int(max_mb)) * 1024 * 1024
        self.sem = threading.Semaphore(max(1, int(jobs)))
        self.locks = {}
        self.lock = threading.Lock()
        self.errors = {}

    def path_for(self, row, fmt):
        return os.path.join(self.dir, f"{row['id']}-{int(row['mtime'])}-{row['size']}.{fmt}")

    def cached(self, row, fmt):
        p = self.path_for(row, fmt)
        return p if os.path.exists(p) else None

    def ensure(self, row, full, fmt=None):
        """Devuelve la ruta del archivo convertido; lo convierte si hace falta (bloquea)."""
        fmt = fmt or target_for(row)
        out = self.path_for(row, fmt)
        if os.path.exists(out):
            os.utime(out, None)
            return out
        with self.lock:
            lk = self.locks.setdefault(out, threading.Lock())
        with lk:
            if os.path.exists(out):
                return out
            with self.sem:
                self._run(row, full, fmt, out)
            with self.lock:
                self.locks.pop(out, None)
        self._trim()
        return out

    def prepare(self, row, full):
        """Convierte en segundo plano (para la siguiente de la cola)."""
        if not needs_transcode(row) or self.cached(row, target_for(row)):
            return False
        threading.Thread(target=self._safe, args=(row, full), daemon=True).start()
        return True

    def _safe(self, row, full):
        try:
            self.ensure(row, full)
        except Exception as e:
            log.warning("no se pudo preparar %s: %s", row["path"], e)

    def _run(self, row, full, fmt, out):
        sr = row["samplerate"] or 0
        ch = row["channels"] or 2
        cmd = ["ffmpeg", "-nostdin", "-hide_banner", "-v", "error", "-i", full,
               "-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1"]
        if fmt == "flac":
            if row["codec"] == "dsd":
                cmd += ["-ar", "88200", "-sample_fmt", "s32"]
            elif sr > 384000:
                cmd += ["-ar", "192000"]
            if ch > 8:
                cmd += ["-ac", "2"]
            cmd += ["-c:a", "flac", "-compression_level", "2", "-f", "flac"]
        else:
            if ch > 2:
                cmd += ["-ac", "2"]
            if sr and sr not in (8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000):
                cmd += ["-ar", "48000" if sr > 44100 else "44100"]
            cmd += ["-c:a", "libmp3lame", "-q:a", "0", "-f", "mp3"]
        tmp = out + ".part"
        t0 = time.time()
        r = subprocess.run(cmd + ["-y", tmp], capture_output=True, timeout=900)
        if r.returncode != 0 or not os.path.exists(tmp) or os.path.getsize(tmp) < 512:
            try:
                os.remove(tmp)
            except OSError:
                pass
            msg = (r.stderr or b"").decode("utf-8", "replace").strip()[-300:]
            raise Msg("err.transcode", detail=msg or "?")
        os.replace(tmp, out)
        log.info("convertido a %s en %.1fs: %s", fmt, time.time() - t0, row["path"])

    def _trim(self):
        try:
            files = []
            for f in os.listdir(self.dir):
                if f.endswith(".part"):
                    continue
                p = os.path.join(self.dir, f)
                s = os.stat(p)
                files.append((s.st_mtime, s.st_size, p))
            total = sum(f[1] for f in files)
            for _, size, p in sorted(files):
                if total <= self.max_bytes:
                    break
                os.remove(p)
                total -= size
        except OSError as e:
            log.warning("no se pudo recortar la caché: %s", e)

    def usage(self):
        total = n = 0
        for f in os.listdir(self.dir):
            try:
                total += os.path.getsize(os.path.join(self.dir, f))
                n += 1
            except OSError:
                pass
        return {"files": n, "mb": round(total / 1048576, 1), "max_mb": self.max_bytes // 1048576}

    def clear(self):
        for f in os.listdir(self.dir):
            if not f.endswith(".part"):
                try:
                    os.remove(os.path.join(self.dir, f))
                except OSError:
                    pass
