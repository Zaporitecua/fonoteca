"""Índice de la música.

Recorre MUSIC_DIR (montada en solo lectura), lee las etiquetas con mutagen y guarda todo
en SQLite. Los archivos que no cambiaron (misma fecha y tamaño) no se vuelven a leer, así
que después del primer escaneo revisar la carpeta es solo listar archivos: importante
cuando la música vive en el disco de Windows y se ve desde WSL, que es lento.

Los ids de las canciones salen de su ruta relativa, así que las listas, las favoritas y
el conteo de reproducciones sobreviven a los re-escaneos.
"""
import gzip
import hashlib
import io
import json
import logging
import os
import re
import sqlite3
import struct
import subprocess
import threading
import time
from base64 import b64decode

import mutagen
from PIL import Image, ImageOps

log = logging.getLogger("fonoteca.library")

# Extensiones que se indexan. Los videos (.mp4, .mkv) se ignoran a propósito; .webm se
# revisa con ffprobe y solo entra si no trae video.
AUDIO_EXT = {
    ".mp3", ".mp2", ".mpa", ".flac", ".fla", ".ogg", ".oga", ".opus", ".spx",
    ".m4a", ".m4b", ".aac", ".adts", ".wav", ".wave", ".w64", ".aif", ".aiff", ".aifc",
    ".wma", ".ape", ".wv", ".tta", ".mpc", ".mp+", ".ofr", ".ofs", ".dsf", ".dff",
    ".ac3", ".eac3", ".amr", ".awb", ".caf", ".au", ".snd", ".tak", ".mka", ".weba", ".webm",
}
IMG_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"}
COVER_NAMES = ["cover", "folder", "front", "album", "albumart", "portada", "caratula",
               "carátula", "artwork", "art", "albumartsmall", "thumb"]
DISC_DIR = re.compile(r"^(cd|disc|disco|disk|dvd)[\s._-]*\d+", re.I)
# Carpetas que nunca tienen tu música (y que harían lentísimo el escaneo si eliges C:\ o tu perfil)
SKIP_DIRS = {"@eaDir", "$RECYCLE.BIN", "$Recycle.Bin", "System Volume Information", "#recycle",
             "lost+found", "AppData", "Application Data", "Local Settings", "$WINDOWS.~BT",
             "$SysReset", "node_modules", "__pycache__"}
# Estas solo se saltan en la raíz de un disco (C:\Windows, C:\Program Files...)
DRIVE_SKIP = {"Windows", "Program Files", "Program Files (x86)", "ProgramData", "Recovery",
              "PerfLogs", "wsl", "wslg"}
DRIVE_ROOT = re.compile(r"^/mnt/[a-z]$|^/mnt$")

# Códecs que los navegadores reproducen tal cual, y en qué contenedores.
NATIVE_CODECS = {"mp3", "flac", "vorbis", "opus", "aac", "pcm"}
NATIVE_EXT = {".mp3", ".flac", ".fla", ".ogg", ".oga", ".opus", ".m4a", ".m4b", ".aac",
              ".adts", ".wav", ".wave", ".webm", ".weba"}
LOSSLESS = {"flac", "alac", "ape", "wavpack", "tta", "pcm", "aiff", "dsd", "ofr", "tak",
            "wav", "wma-lossless"}

FIELDS = ["id", "title", "artist", "album", "albumartist", "year", "track", "disc",
          "duration", "codec", "ext", "samplerate", "bits", "bitrate", "channels",
          "folder", "file", "cover", "rgt", "rga", "added", "plays", "last", "fav", "lossless",
          "genre", "tracks"]

ALIASES = {
    "title": ["title", "tit2", "©nam", "wm/title"],
    "artist": ["artist", "tpe1", "©art", "author", "wm/author"],
    "album": ["album", "talb", "©alb", "wm/albumtitle"],
    "albumartist": ["albumartist", "album artist", "album_artist", "tpe2", "aart",
                    "wm/albumartist", "ensemble"],
    "genre": ["genre", "tcon", "©gen", "wm/genre"],
    "date": ["date", "year", "tdrc", "tyer", "tdor", "©day", "wm/year", "originaldate",
             "originalyear", "wm/originalreleaseyear"],
    "track": ["tracknumber", "track", "trck", "trkn", "wm/tracknumber", "wm/track"],
    "tracktotal": ["tracktotal", "totaltracks"],
    "disc": ["discnumber", "disc", "disk", "tpos", "wm/partofset"],
    "rg_track": ["replaygain_track_gain", "txxx:replaygain_track_gain",
                 "----:com.apple.itunes:replaygain_track_gain"],
    "rg_album": ["replaygain_album_gain", "txxx:replaygain_album_gain",
                 "----:com.apple.itunes:replaygain_album_gain"],
    "r128_track": ["r128_track_gain"],
    "r128_album": ["r128_album_gain"],
}
BINARY_KEYS = ("apic", "covr", "metadata_block_picture", "wm/picture", "cover art", "pic",
               "geob", "priv", "uslt", "sylt", "lyrics", "unsyncedlyrics", "©lyr", "wm/lyrics",
               "comment", "comm", "description", "mcdi", "ufid", "rva2", "encodedby")


def track_id(path):
    """El id sale de la ruta completa en el equipo: sobrevive a cambios de carpeta."""
    return hashlib.sha1(path.encode("utf-8", "surrogateescape")).hexdigest()[:16]


# ------------------------------------------------------------------ etiquetas ---
def _text(x):
    if isinstance(x, (bytes, bytearray)):
        return bytes(x).decode("utf-8", "replace")
    if isinstance(x, tuple):
        return "/".join(str(i) for i in x if i is not None)
    return str(x)


def flatten_tags(tags):
    """Junta las etiquetas de cualquier formato en un dict de textos con llaves en minúscula."""
    out = {}
    if tags is None:
        return out
    try:
        items = list(tags.items())
    except Exception:
        return out
    for k, v in items:
        key = str(k).lower()
        if key.startswith(BINARY_KEYS) or key in out:
            continue
        vals = v if isinstance(v, list) else [v]
        parts = []
        for x in vals[:4]:
            try:
                t = _text(x).strip().strip("\x00")
            except Exception:
                continue
            if t:
                parts.append(t)
        if parts:
            out[key] = parts[0][:400]
    return out


def _pick(flat, name):
    for k in ALIASES[name]:
        v = flat.get(k)
        if v:
            return v
    return ""


def _num(s):
    m = re.match(r"\s*(\d+)(?:\s*/\s*(\d+))?", s or "")
    if not m:
        return 0, 0
    return int(m.group(1)), int(m.group(2) or 0)


def _gain(s):
    m = re.search(r"[-+]?\d+(?:\.\d+)?", s or "")
    if not m:
        return None
    try:
        g = float(m.group(0))
    except ValueError:
        return None
    return g if -40 < g < 40 else None


def codec_of(mf, ext):
    n = type(mf).__name__
    info = mf.info
    if n in ("MP3", "EasyMP3"):
        return "mp3" if getattr(info, "layer", 3) == 3 else "mp2"
    if n in ("FLAC", "OggFLAC"):
        return "flac"
    if n == "OggVorbis":
        return "vorbis"
    if n == "OggOpus":
        return "opus"
    if n == "OggSpeex":
        return "speex"
    if n in ("MP4", "EasyMP4"):
        c = (getattr(info, "codec", "") or "").lower()
        if c == "alac":
            return "alac"
        if c.startswith("mp4a.40") or c in ("mp4a", ""):
            return "aac"
        if c in ("mp4a.69", "mp4a.6b"):
            return "mp3"
        return c or "aac"
    if n == "AAC":
        return "aac"
    if n == "ASF":
        cn = (getattr(info, "codec_name", "") or "").lower()
        return "wma-lossless" if "lossless" in cn else "wma"
    if n == "WAVE":
        return "pcm"
    if n == "AIFF":
        return "aiff"
    if n == "MonkeysAudio":
        return "ape"
    if n == "WavPack":
        return "wavpack"
    if n in ("TrueAudio", "EasyTrueAudio"):
        return "tta"
    if n == "Musepack":
        return "mpc"
    if n == "OptimFROG":
        return "ofr"
    if n in ("DSF", "DSDIFF"):
        return "dsd"
    if n == "AC3":
        return "ac3"
    if n == "TAK":
        return "tak"
    return ext.lstrip(".")


def _apic_bytes(tags):
    best = None
    for key in list(tags.keys()):
        if str(key).startswith("APIC"):
            fr = tags[key]
            if getattr(fr, "type", 0) == 3:
                return fr.data
            best = best or fr.data
    return best


def embedded_cover(full):
    """Bytes de la portada incrustada (si la hay), en cualquier formato."""
    try:
        mf = mutagen.File(full)
    except Exception:
        return None
    if mf is None:
        return None
    pics = getattr(mf, "pictures", None)
    if pics:
        front = [p for p in pics if getattr(p, "type", 0) == 3]
        return (front or pics)[0].data
    tags = mf.tags
    if tags is None:
        return None
    try:
        if hasattr(tags, "getall") or any(str(k).startswith("APIC") for k in tags.keys()):
            d = _apic_bytes(tags)
            if d:
                return d
    except Exception:
        pass
    try:
        if "covr" in tags and tags["covr"]:
            return bytes(tags["covr"][0])
    except Exception:
        pass
    for key in ("metadata_block_picture", "METADATA_BLOCK_PICTURE"):
        try:
            vals = tags.get(key)
        except Exception:
            vals = None
        if vals:
            try:
                from mutagen.flac import Picture
                return Picture(b64decode(vals[0])).data
            except Exception:
                pass
    try:
        vals = tags.get("WM/Picture")
        if vals:
            raw = bytes(vals[0].value)
            # WM/Picture: tipo(1) tamaño(4) mime\0\0 descripción\0\0 datos
            size = struct.unpack_from("<I", raw, 1)[0]
            return raw[-size:]
    except Exception:
        pass
    for key in ("Cover Art (Front)", "Cover Art (Back)"):
        try:
            v = tags.get(key)
            if v is not None:
                raw = bytes(v.value)
                return raw[raw.index(b"\x00") + 1:]
        except Exception:
            pass
    return None


def _has_cover(mf):
    if getattr(mf, "pictures", None):
        return True
    tags = mf.tags
    if tags is None:
        return False
    try:
        keys = [str(k) for k in tags.keys()]
    except Exception:
        return False
    for k in keys:
        kl = k.lower()
        if kl.startswith("apic") or kl in ("covr", "metadata_block_picture", "wm/picture") \
                or kl.startswith("cover art"):
            return True
    return False


def parse_wav(full):
    """fmt (códec y bits) y las etiquetas LIST/INFO de un WAV, que mutagen no lee."""
    info, fmt = {}, None
    try:
        with open(full, "rb") as f:
            head = f.read(12)
            if len(head) < 12 or head[:4] not in (b"RIFF", b"RF64") or head[8:12] != b"WAVE":
                return fmt, info
            for _ in range(64):
                h = f.read(8)
                if len(h) < 8:
                    break
                cid, size = h[:4], struct.unpack("<I", h[4:])[0]
                if cid == b"fmt ":
                    d = f.read(min(size, 64))
                    fmt = {"tag": struct.unpack_from("<H", d, 0)[0],
                           "bits": struct.unpack_from("<H", d, 14)[0] if len(d) >= 16 else 0}
                    f.seek(size - len(d) + (size & 1), 1)
                elif cid == b"LIST" and size < 1 << 20:
                    d = f.read(size)
                    if d[:4] == b"INFO":
                        p = 4
                        while p + 8 <= len(d):
                            sid, ssz = d[p:p + 4], struct.unpack_from("<I", d, p + 4)[0]
                            val = d[p + 8:p + 8 + ssz].split(b"\x00")[0]
                            for enc in ("utf-8", "cp1252"):
                                try:
                                    info[sid.decode("latin-1")] = val.decode(enc).strip()
                                    break
                                except UnicodeDecodeError:
                                    continue
                            p += 8 + ssz + (ssz & 1)
                    if size & 1:
                        f.seek(1, 1)
                else:
                    if size == 0xFFFFFFFF:
                        break
                    f.seek(size + (size & 1), 1)
    except OSError:
        pass
    return fmt, info


def ffprobe(full):
    try:
        r = subprocess.run(["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format",
                            "-show_streams", full], capture_output=True, timeout=30)
        return json.loads(r.stdout or b"{}")
    except Exception:
        return {}


YT_ID = re.compile(r"\s*[\[(][A-Za-z0-9_-]{11}[\])]\s*$")
LEAD_NUM = re.compile(r"^\s*(\d{1,3})(?:\s*[-._)]\s*|\s+)(?=\S)")


def guess_from_name(stem):
    """'03 - Artista - Título [abcdefghijk]' -> (3, 'Artista', 'Título')."""
    s = YT_ID.sub("", stem).replace("_", " ").strip()
    num = 0
    m = LEAD_NUM.match(s)
    if m and not re.match(r"^\d{4}\b", s):
        num = int(m.group(1))
        s = s[m.end():]
    artist, title = "", s
    if " - " in s:
        a, t = s.split(" - ", 1)
        if a.strip() and t.strip():
            artist, title = a.strip(), t.strip()
    return num, artist, title.strip() or stem


def read_meta(full, ext):
    m = dict(title="", artist="", album="", albumartist="", genre="", year=0, track=0,
             tracks=0, disc=0, duration=0.0, codec="", samplerate=0, bits=0, bitrate=0,
             channels=0, rgt=None, rga=None, emb=0)
    flat = {}
    mf = None
    try:
        mf = mutagen.File(full)
    except Exception as e:
        log.debug("mutagen no pudo leer %s: %s", full, e)
    if mf is not None and type(mf).__name__ != "SMF":
        info = mf.info
        m["duration"] = float(getattr(info, "length", 0) or 0)
        m["samplerate"] = int(getattr(info, "sample_rate", 0) or 0)
        m["bits"] = int(getattr(info, "bits_per_sample", 0) or 0)
        m["bitrate"] = int(getattr(info, "bitrate", 0) or 0)
        m["channels"] = int(getattr(info, "channels", 0) or 0)
        m["codec"] = codec_of(mf, ext)
        if m["codec"] == "opus" and not m["samplerate"]:
            m["samplerate"] = 48000  # Opus siempre decodifica a 48 kHz
        flat = flatten_tags(mf.tags)
        m["emb"] = 1 if _has_cover(mf) else 0
    if ext in (".wav", ".wave"):
        fmt, info = parse_wav(full)
        if fmt:
            m["codec"] = "pcm" if fmt["tag"] in (1, 3, 0xFFFE) else "wav"
            m["bits"] = m["bits"] or fmt["bits"]
        for k, a in (("INAM", "title"), ("IART", "artist"), ("IPRD", "album"),
                     ("ICRD", "date"), ("IGNR", "genre"), ("ITRK", "tracknumber")):
            if info.get(k) and not flat.get(a):
                flat[a] = info[k]
    if not m["codec"] or not m["duration"]:
        pr = ffprobe(full)
        streams = pr.get("streams") or []
        aud = next((s for s in streams if s.get("codec_type") == "audio"), None)
        if aud is None:
            return None
        if any(s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")
               for s in streams):
            return None  # es un video
        fmtd = pr.get("format") or {}
        cn = (aud.get("codec_name") or "").lower()
        m["codec"] = m["codec"] or {"pcm_s16le": "pcm", "pcm_s24le": "pcm", "pcm_s32le": "pcm",
                                    "pcm_f32le": "pcm", "wmav2": "wma", "wmav1": "wma",
                                    "wmalossless": "wma-lossless", "dsd_lsbf": "dsd",
                                    "dsd_msbf": "dsd", "dsd_lsbf_planar": "dsd",
                                    "dsd_msbf_planar": "dsd", "amr_nb": "amr", "amr_wb": "amr",
                                    "eac3": "ac3"}.get(cn, cn)
        if m["codec"].startswith("pcm_"):
            m["codec"] = "wav" if ext not in (".wav", ".wave") else "pcm"
        m["duration"] = m["duration"] or float(fmtd.get("duration") or aud.get("duration") or 0)
        m["samplerate"] = m["samplerate"] or int(aud.get("sample_rate") or 0)
        m["channels"] = m["channels"] or int(aud.get("channels") or 0)
        m["bitrate"] = m["bitrate"] or int(fmtd.get("bit_rate") or aud.get("bit_rate") or 0)
        m["bits"] = m["bits"] or int(aud.get("bits_per_raw_sample") or 0)
        for k, v in {**(fmtd.get("tags") or {}), **(aud.get("tags") or {})}.items():
            flat.setdefault(str(k).lower(), str(v)[:400])
    m["title"] = _pick(flat, "title")
    m["artist"] = _pick(flat, "artist")
    m["album"] = _pick(flat, "album")
    m["albumartist"] = _pick(flat, "albumartist")
    g = re.sub(r"^\(\d+\)", "", _pick(flat, "genre")).strip()
    m["genre"] = g
    y = re.search(r"(1[89]\d\d|2[01]\d\d)", _pick(flat, "date"))
    m["year"] = int(y.group(1)) if y else 0
    m["track"], m["tracks"] = _num(_pick(flat, "track"))
    if not m["tracks"]:
        m["tracks"] = _num(_pick(flat, "tracktotal"))[0]
    m["disc"] = _num(_pick(flat, "disc"))[0]
    m["rgt"] = _gain(_pick(flat, "rg_track"))
    m["rga"] = _gain(_pick(flat, "rg_album"))
    # Opus guarda la ganancia en Q7.8 con referencia -23 LUFS (ReplayGain usa -18).
    if m["rgt"] is None and _pick(flat, "r128_track"):
        try:
            m["rgt"] = int(_pick(flat, "r128_track")) / 256 + 5
        except ValueError:
            pass
    if m["rga"] is None and _pick(flat, "r128_album"):
        try:
            m["rga"] = int(_pick(flat, "r128_album")) / 256 + 5
        except ValueError:
            pass
    return m


_LRC_TS = re.compile(r"\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]")


def _fix_lyrics(text):
    """Arregla letras mal guardadas por algunos programas de descarga:
    - saltos escritos como texto (\n literal) o perdidos, con una "n" pegada en su lugar
      ("the heatn[00:11.28]Poppin'…"), que dejan toda la letra en un solo renglón;
    - varios tiempos [mm:ss] en el mismo renglón, cada uno con su línea."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if "\n" not in text and "\\n" in text:
        text = text.replace("\\n", "\n")
    if _LRC_TS.search(text):
        lines = text.split("\n")
        # un tiempo que viene después de texto empieza una línea nueva ("[00:01][00:05]x" se respeta)
        text = re.sub(r"(?<=[^\]\n])\s*(" + _LRC_TS.pattern + ")", r"\n\1", text)
        if len(lines) == 1:
            parts = text.split("\n")
            body = parts[:-1]
            # si TODAS las líneas (menos la última) acaban en "n", esa n es el salto perdido
            if len(body) >= 2 and all(x.endswith("n") for x in body):
                text = "\n".join([x[:-1] for x in body] + parts[-1:])
        return text
    if "\n" not in text and len(text) > 80:
        # sin tiempos y en un solo renglón: "…the heatnPoppin' pills…" → "…the heat\nPoppin' pills…"
        rx = re.compile(r"(?<=[a-z0-9',!?)\]])n(?=[A-ZÁÉÍÓÚÑ¿¡\"(])")
        if len(rx.findall(text)) >= 3:
            text = rx.sub("\n", text)
    return text


def read_lyrics(full):
    """Letra: la que tenga tiempos gana; si hay de los dos tipos, primero el .lrc/.txt al
    lado del archivo y luego la incrustada en las etiquetas."""
    found = []
    stem = os.path.splitext(full)[0]
    for ext, src in ((".lrc", "lrc"), (".LRC", "lrc"), (".txt", "txt")):
        p = stem + ext
        if os.path.isfile(p) and os.path.getsize(p) < 512 * 1024:
            raw = open(p, "rb").read()
            for enc in ("utf-8-sig", "cp1252", "latin-1"):
                try:
                    found.append((raw.decode(enc), src))
                    break
                except UnicodeDecodeError:
                    continue
    try:
        mf = mutagen.File(full)
    except Exception:
        mf = None
    tags = mf.tags if mf is not None else None
    try:
        keys = list(tags.keys()) if tags is not None else []
    except Exception:
        keys = []
    for k in keys:
        kl = str(k).lower()
        if kl.startswith("uslt") or kl in ("lyrics", "unsyncedlyrics", "©lyr", "wm/lyrics",
                                           "syncedlyrics", "lyrics-eng"):
            v = tags[k]
            v = v[0] if isinstance(v, list) and v else v
            t = getattr(v, "text", None)
            t = t if isinstance(t, str) else _text(v)
            if t and t.strip():
                found.append((t, "tag"))
    found = [(_fix_lyrics(t), src) for t, src in found]
    for t, src in found:
        if len(_LRC_TS.findall(t)) >= 2:
            return {"text": t, "source": src}
    if found:
        return {"text": found[0][0], "source": found[0][1]}
    return {"text": "", "source": ""}


# --------------------------------------------------------------- biblioteca ---
def _under(path, base):
    """¿path está dentro de base? (rutas del equipo, ya normalizadas)"""
    base = base.rstrip("/")
    return path == base or path.startswith(base + "/")


class Library:
    """Las canciones se guardan con su ruta completa EN EL EQUIPO (p. ej.
    /mnt/c/Users/ana/Music/Álbum/01.flac) y su id sale de esa ruta. Así, al cambiar de
    carpeta desde la app, lo que ya se leyó no se vuelve a leer y las favoritas, listas y
    reproducciones siguen apuntando a la misma canción."""

    def __init__(self, data_dir, name="", scan_interval=120):
        self.host_root = None   # carpeta elegida, como ruta del equipo
        self.root = None        # la misma, vista dentro del contenedor
        self.data = data_dir
        self.name = name
        self.scan_interval = max(15, int(scan_interval))
        self.covers_dir = os.path.join(data_dir, "covers")
        os.makedirs(self.covers_dir, exist_ok=True)
        self.db_path = os.path.join(data_dir, "fonoteca.db")
        self._local = threading.local()
        self._lock = threading.Lock()
        self._root_lock = threading.RLock()
        self._gen = 0
        self._cover_locks = {}
        self._payload = None
        self.version = 0
        self.status = {"scanning": False, "done": 0, "total": 0, "found": 0, "last": 0,
                       "error": "", "took": 0, "root_ok": False}
        self._wake = threading.Event()
        self._init_db()
        self.version = self._count_version()

    # -- base de datos
    def db(self):
        c = getattr(self._local, "c", None)
        if c is None:
            c = sqlite3.connect(self.db_path, timeout=30, isolation_level=None)
            c.row_factory = sqlite3.Row
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=NORMAL")
            self._local.c = c
        return c

    def _init_db(self):
        self.db().executescript("""
        CREATE TABLE IF NOT EXISTS tracks(
            id TEXT PRIMARY KEY, path TEXT UNIQUE, folder TEXT, file TEXT, ext TEXT,
            mtime REAL, size INTEGER, title TEXT, artist TEXT, album TEXT, albumartist TEXT,
            genre TEXT, year INTEGER, track INTEGER, tracks INTEGER, disc INTEGER,
            duration REAL, codec TEXT, samplerate INTEGER, bits INTEGER, bitrate INTEGER,
            channels INTEGER, rgt REAL, rga REAL, emb INTEGER, added REAL);
        CREATE INDEX IF NOT EXISTS tracks_folder ON tracks(folder);
        CREATE TABLE IF NOT EXISTS dirs(path TEXT PRIMARY KEY, cover TEXT, cover_mtime REAL);
        CREATE TABLE IF NOT EXISTS stats(id TEXT PRIMARY KEY, plays INTEGER DEFAULT 0,
            last REAL DEFAULT 0, fav INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT, created REAL, updated REAL);
        CREATE TABLE IF NOT EXISTS playlist_items(playlist_id INTEGER, pos INTEGER,
            track_id TEXT, PRIMARY KEY(playlist_id, pos));
        CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE IF NOT EXISTS skipped(path TEXT PRIMARY KEY, mtime REAL, size INTEGER);
        """)

    def meta_get(self, k, default=None):
        r = self.db().execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
        return r["v"] if r else default

    def meta_set(self, k, v):
        if v is None:
            self.db().execute("DELETE FROM meta WHERE k=?", (k,))
        else:
            self.db().execute("INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)", (k, str(v)))

    def migrate_v1(self, old_host_root):
        """La primera versión guardaba rutas relativas a /music. Si se sabe a qué carpeta del
        equipo correspondía (MUSIC_DIR del .env), se pasan a rutas completas y se reasignan
        favoritas, reproducciones y listas; si no, se olvida el índice (se vuelve a leer).
        Devuelve True si hubo que migrar (los ids cambiaron)."""
        db = self.db()
        if self.meta_get("scheme") == "2":
            return False
        rows = db.execute("SELECT id, path, folder FROM tracks").fetchall()
        old = [r for r in rows if not r["path"].startswith("/")]
        if not old:
            self.meta_set("scheme", "2")
            return False
        mapping = {}
        db.execute("BEGIN")
        try:
            if old_host_root:
                base = old_host_root.rstrip("/")
                for r in old:
                    host = f"{base}/{r['path']}"
                    nid = track_id(host)
                    mapping[r["id"]] = nid
                    db.execute("UPDATE tracks SET id=?, path=?, folder=? WHERE id=?",
                               (nid, host, os.path.dirname(host), r["id"]))
                for oid, nid in mapping.items():
                    st = db.execute("SELECT * FROM stats WHERE id=?", (oid,)).fetchone()
                    if st:
                        db.execute("DELETE FROM stats WHERE id=?", (oid,))
                        db.execute("INSERT OR REPLACE INTO stats(id,plays,last,fav) VALUES(?,?,?,?)",
                                   (nid, st["plays"], st["last"], st["fav"]))
                    db.execute("UPDATE playlist_items SET track_id=? WHERE track_id=?", (nid, oid))
            else:
                db.executemany("DELETE FROM tracks WHERE id=?", [(r["id"],) for r in old])
            db.execute("DELETE FROM dirs")
            db.execute("INSERT OR REPLACE INTO meta(k,v) VALUES('scheme','2')")
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        for f in os.listdir(self.covers_dir):  # se regeneran con las rutas nuevas
            try:
                os.remove(os.path.join(self.covers_dir, f))
            except OSError:
                pass
        log.info("índice migrado: %d canciones reasignadas", len(mapping))
        self._bump()
        return True

    def _count_version(self):
        r = self.db().execute("SELECT v FROM meta WHERE k='version'").fetchone()
        return int(r["v"]) if r else 1

    def _bump(self):
        with self._lock:
            self.version += 1
            self._payload = None
            self.db().execute("INSERT OR REPLACE INTO meta(k,v) VALUES('version',?)",
                              (str(self.version),))

    def invalidate(self):
        """Algo de las estadísticas cambió: rehace la respuesta de /api/library."""
        self._bump()

    # -- carpeta
    def set_root(self, container_path, host_path):
        """Cambia la carpeta de música en caliente. Lo que queda fuera no se muestra, pero
        se queda en caché: si regresas a esa carpeta no hay que volver a leer etiquetas.
        (Las favoritas, listas y reproducciones se guardan aparte y no se pierden.)"""
        with self._root_lock:
            self._gen += 1
            self.root = container_path
            self.host_root = (host_path.rstrip("/") or "/") if host_path else None
            self.status.update(root_ok=bool(self.root and os.path.isdir(self.root)), error="",
                               found=0, done=0, total=0)
        self._bump()
        self._wake.set()

    def _prefix(self, host_root):
        return host_root.rstrip("/") + "/"

    def counts(self):
        """Canciones, duración y tamaño de lo que hay en la carpeta actual."""
        with self._root_lock:
            host_root = self.host_root
        if not host_root:
            return {"c": 0, "d": 0, "s": 0}
        pre = self._prefix(host_root)
        r = self.db().execute("SELECT COUNT(*) c, COALESCE(SUM(duration),0) d, COALESCE(SUM(size),0) s "
                              "FROM tracks WHERE substr(path, 1, ?) = ?", (len(pre), pre)).fetchone()
        return {"c": r["c"], "d": r["d"], "s": r["s"]}

    def _host(self, rel):
        base = self.host_root.rstrip("/")
        return f"{base}/{rel}" if rel else (base or "/")

    def _rel(self, host):
        """Ruta del equipo -> relativa a la carpeta elegida ('' si es la carpeta misma)."""
        base = self.host_root.rstrip("/")
        return host[len(base):].lstrip("/") if base else host.lstrip("/")

    # -- escaneo
    def start(self):
        threading.Thread(target=self._loop, name="scanner", daemon=True).start()

    def rescan(self):
        self._wake.set()

    def _loop(self):
        while True:
            self._wake.clear()
            try:
                self.scan()
            except Exception as e:  # nunca dejar morir el hilo
                log.exception("falló el escaneo")
                self.status["error"] = str(e)
                self.status["scanning"] = False
            self._wake.wait(self.scan_interval)

    def _walk(self, root, gen, host_root=""):
        """(ruta relativa, ruta completa, mtime, tamaño, ext) de cada audio, y las imágenes
        de cada carpeta. Sigue accesos directos a carpetas sin caer en ciclos."""
        files, dir_imgs = [], {}
        stack = [""]
        seen = set()
        real_root = os.path.realpath(root)
        try:
            st0 = os.stat(root)
            seen.add((st0.st_dev, st0.st_ino))
        except OSError:
            pass
        while stack:
            if gen != self._gen:
                return None, None
            rel_dir = stack.pop()
            full_dir = os.path.join(root, rel_dir) if rel_dir else root
            try:
                it = list(os.scandir(full_dir))
            except OSError as e:
                log.warning("no se pudo leer %s: %s", full_dir, e)
                continue
            imgs = []
            at_drive = bool(DRIVE_ROOT.match(f"{host_root.rstrip('/')}/{rel_dir}".rstrip("/")))
            for de in it:
                name = de.name
                if name.startswith(".") or name in SKIP_DIRS or (at_drive and name in DRIVE_SKIP):
                    continue
                rel = f"{rel_dir}/{name}" if rel_dir else name
                try:
                    if de.is_dir(follow_symlinks=True):
                        if de.is_symlink():
                            # accesos directos: solo si apuntan a algo dentro de la carpeta elegida
                            real = os.path.realpath(de.path)
                            if real != real_root and not real.startswith(real_root + os.sep):
                                continue
                        st = de.stat()
                        key = (st.st_dev, st.st_ino)
                        if key not in seen:
                            seen.add(key)
                            stack.append(rel)
                        continue
                except OSError:
                    continue
                ext = os.path.splitext(name)[1].lower()
                if ext in AUDIO_EXT:
                    try:
                        st = de.stat()
                    except OSError:
                        continue
                    if st.st_size > 1024:
                        files.append((rel, de.path, st.st_mtime, st.st_size, ext))
                elif ext in IMG_EXT:
                    try:
                        st = de.stat()
                        imgs.append((name, st.st_mtime, st.st_size))
                    except OSError:
                        pass
            if imgs:
                dir_imgs[rel_dir] = imgs
        return files, dir_imgs

    @staticmethod
    def _best_cover(imgs):
        def score(item):
            stem = os.path.splitext(item[0])[0].lower()
            for i, n in enumerate(COVER_NAMES):
                if stem == n or stem.startswith(n + " ") or stem.startswith(n + "_") \
                        or stem.startswith(n + "-") or stem.startswith(n + "("):
                    return (0, i, -item[2])
            if any(w in stem for w in ("back", "trasera", "cd", "disc", "inlay", "booklet")):
                return (3, 0, -item[2])
            return (2, 0, -item[2])
        imgs = [i for i in imgs if i[2] > 2048]
        if not imgs:
            return None
        best = sorted(imgs, key=score)[0]
        return best if score(best)[0] < 3 else None

    def scan(self):
        st = self.status
        with self._root_lock:
            root, host_root, gen = self.root, self.host_root, self._gen
        if not root:
            st.update(scanning=False, root_ok=False, found=0)
            return
        if not os.path.isdir(root):
            # disco desconectado o carpeta movida: no se toca el índice
            st.update(scanning=False, root_ok=False, error="missing")
            log.warning("no encuentro la carpeta de música %s", host_root)
            return
        st.update(scanning=True, error="", root_ok=True, done=0, total=0)
        t0 = time.time()
        files, dir_imgs = self._walk(root, gen, host_root)
        if files is None:
            return  # cambiaron de carpeta a medio camino; el siguiente escaneo ya va
        st["found"] = len(files)
        db = self.db()
        base = host_root.rstrip("/")
        prefix = base + "/"
        known = {r["path"]: (r["mtime"], r["size"]) for r in
                 db.execute("SELECT path, mtime, size FROM tracks WHERE substr(path, 1, ?) = ?",
                            (len(prefix), prefix))}
        hosted = [(f"{prefix}{rel}", full, mtime, size, ext) for rel, full, mtime, size, ext in files]
        # videos y archivos ilegibles ya revisados (con la misma fecha y tamaño) no se vuelven a abrir
        skipped = {r["path"]: (r["mtime"], r["size"]) for r in
                   db.execute("SELECT * FROM skipped WHERE substr(path, 1, ?) = ?", (len(prefix), prefix))}
        todo = [f for f in hosted if known.get(f[0]) != (f[2], f[3]) and skipped.get(f[0]) != (f[2], f[3])]
        seen = {f[0] for f in hosted}
        gone = [p for p in known if p not in seen]
        st.update(total=len(todo), done=0)
        changed = False
        with self._root_lock:
            if gen != self._gen:
                st["scanning"] = False
                return
            if gone:
                db.executemany("DELETE FROM tracks WHERE path=?", [(p,) for p in gone])
                changed = True
            gone_sk = [p for p in skipped if p not in seen]
            if gone_sk:
                db.executemany("DELETE FROM skipped WHERE path=?", [(p,) for p in gone_sk])
        batch, last_bump = [], time.time()
        now = time.time()
        for host, full, mtime, size, ext in todo:
            if gen != self._gen:
                st["scanning"] = False
                return
            try:
                meta = read_meta(full, ext)
            except Exception as e:
                log.warning("no se pudo leer %s: %s", host, e)
                meta = None
            st["done"] += 1
            if meta is None:
                db.execute("INSERT OR REPLACE INTO skipped(path, mtime, size) VALUES(?,?,?)",
                           (host, mtime, size))
                continue
            folder, file = os.path.split(host)
            stem = os.path.splitext(file)[0]
            num, gartist, gtitle = guess_from_name(stem)
            batch.append((
                track_id(host), host, folder, file, ext, mtime, size,
                meta["title"] or gtitle, meta["artist"] or gartist, meta["album"],
                meta["albumartist"], meta["genre"], meta["year"], meta["track"] or num,
                meta["tracks"], meta["disc"], meta["duration"], meta["codec"],
                meta["samplerate"], meta["bits"], meta["bitrate"], meta["channels"],
                meta["rgt"], meta["rga"], meta["emb"], now if host not in known else None))
            if len(batch) >= 100:
                if not self._save(batch, gen):
                    st["scanning"] = False
                    return
                batch, changed = [], True
                if time.time() - last_bump > 4:  # que la biblioteca se vaya llenando
                    self._bump()
                    last_bump = time.time()
        if batch:
            if not self._save(batch, gen):
                st["scanning"] = False
                return
            changed = True
        # portadas de carpeta
        new = {}
        for d, imgs in dir_imgs.items():
            b = self._best_cover(imgs)
            if b:
                new[self._host(d) if d else base or "/"] = (b[0], b[1])
        with self._root_lock:
            if gen != self._gen:
                st["scanning"] = False
                return
            root_key = base or "/"
            rows = {r["path"]: (r["cover"], r["cover_mtime"]) for r in db.execute(
                "SELECT * FROM dirs WHERE path = ? OR substr(path, 1, ?) = ?", (root_key, len(prefix), prefix))}
            if new != rows:
                db.execute("DELETE FROM dirs WHERE path = ? OR substr(path, 1, ?) = ?",
                           (root_key, len(prefix), prefix))
                db.executemany("INSERT OR REPLACE INTO dirs(path,cover,cover_mtime) VALUES(?,?,?)",
                               [(d, c, m) for d, (c, m) in new.items()])
                changed = True
        if changed:
            self._bump()
        st.update(scanning=False, last=time.time(), took=round(time.time() - t0, 1),
                  total=0, done=0)
        log.info("escaneo: %d archivos, %d leídos, %d quitados en %.1fs", len(files),
                 len(todo), len(gone), time.time() - t0)

    def _save(self, batch, gen):
        with self._root_lock:
            if gen != self._gen:
                return False
            self.db().executemany("""
                INSERT INTO tracks(id,path,folder,file,ext,mtime,size,title,artist,album,albumartist,
                    genre,year,track,tracks,disc,duration,codec,samplerate,bits,bitrate,channels,
                    rgt,rga,emb,added)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?, strftime('%s','now')))
                ON CONFLICT(path) DO UPDATE SET mtime=excluded.mtime, size=excluded.size,
                    title=excluded.title, artist=excluded.artist, album=excluded.album,
                    albumartist=excluded.albumartist, genre=excluded.genre, year=excluded.year,
                    track=excluded.track, tracks=excluded.tracks, disc=excluded.disc,
                    duration=excluded.duration, codec=excluded.codec, samplerate=excluded.samplerate,
                    bits=excluded.bits, bitrate=excluded.bitrate, channels=excluded.channels,
                    rgt=excluded.rgt, rga=excluded.rga, emb=excluded.emb, ext=excluded.ext
            """, batch)
        return True

    # -- consultas
    def _dir_cover(self, folder):
        """Portada de la carpeta, o de la carpeta de arriba si esta es 'CD1', 'Disco 2'...
        (folder es ruta del equipo)."""
        db = self.db()
        r = db.execute("SELECT cover, cover_mtime FROM dirs WHERE path=?", (folder,)).fetchone()
        if r:
            return folder, r["cover"], r["cover_mtime"]
        if DISC_DIR.match(os.path.basename(folder)):
            parent = os.path.dirname(folder)
            r = db.execute("SELECT cover, cover_mtime FROM dirs WHERE path=?", (parent,)).fetchone()
            if r:
                return parent, r["cover"], r["cover_mtime"]
        return None

    def payload(self):
        """Toda la biblioteca en un JSON compacto (y comprimido): el navegador agrupa,
        ordena y busca sin volver a preguntar. Las carpetas van relativas a la elegida."""
        with self._lock:
            if self._payload and self._payload[0] == self.version:
                return self._payload[1], self._payload[2]
            version = self.version
        with self._root_lock:
            host_root = self.host_root
        db = self.db()
        dirs = {r["path"]: r["cover_mtime"] for r in db.execute("SELECT * FROM dirs")}
        pre = self._prefix(host_root) if host_root else ""
        rows = db.execute("""
            SELECT t.*, COALESCE(s.plays,0) plays, COALESCE(s.last,0) last, COALESCE(s.fav,0) fav
            FROM tracks t LEFT JOIN stats s ON s.id=t.id WHERE substr(t.path, 1, ?) = ?""",
            (len(pre), pre)).fetchall() if host_root else []
        out = []
        for r in rows:
            hfolder = r["folder"]
            if not _under(hfolder, host_root):
                continue
            cv = ""
            if r["emb"]:
                cv = "e%x" % int(r["mtime"])
            else:
                dm = dirs.get(hfolder)
                if dm is None and DISC_DIR.match(os.path.basename(hfolder)):
                    dm = dirs.get(os.path.dirname(hfolder))
                if dm is not None:
                    cv = "d%x" % int(dm)
            base = host_root.rstrip("/")
            folder = hfolder[len(base):].lstrip("/") if base else hfolder.lstrip("/")
            out.append([r["id"], r["title"], r["artist"], r["album"], r["albumartist"],
                        r["year"], r["track"], r["disc"], round(r["duration"] or 0, 2), r["codec"],
                        r["ext"].lstrip("."), r["samplerate"], r["bits"], r["bitrate"],
                        r["channels"], folder, r["file"], cv, r["rgt"], r["rga"],
                        int(r["added"] or 0), r["plays"], int(r["last"]), r["fav"],
                        1 if r["codec"] in LOSSLESS else 0, r["genre"] or "", r["tracks"] or 0])
        body = json.dumps({"version": version, "name": self.name, "fields": FIELDS,
                           "tracks": out}, ensure_ascii=False, separators=(",", ":")).encode()
        gz = gzip.compress(body, 6)
        with self._lock:
            self._payload = (version, body, gz)
        return body, gz

    def get(self, tid):
        return self.db().execute("SELECT * FROM tracks WHERE id=?", (tid,)).fetchone()

    def in_root(self, host):
        with self._root_lock:
            return bool(self.host_root) and _under(host, self.host_root)

    def container_path(self, host):
        """Ruta del equipo -> ruta dentro del contenedor (solo dentro de la carpeta elegida)."""
        with self._root_lock:
            if not self.host_root or not self.root or not _under(host, self.host_root):
                raise FileNotFoundError(host)
            rel = self._rel(host)
            return os.path.join(self.root, rel) if rel else self.root

    def full_path(self, row):
        # Las rutas vienen del propio escaneo (nunca del navegador).
        return self.container_path(row["path"])

    # -- portadas
    def cover_file(self, tid, size):
        row = self.get(tid)
        if row is None:
            return None
        size = 96 if size <= 120 else 320 if size <= 400 else 640
        src = None
        try:
            if row["emb"]:
                src = ("e", row["path"], self.full_path(row), row["mtime"])
            else:
                dc = self._dir_cover(row["folder"])
                if dc:
                    host = f"{dc[0].rstrip('/')}/{dc[1]}"
                    src = ("d", host, self.container_path(host), dc[2])
        except FileNotFoundError:
            return None
        if src is None:
            return None
        key = hashlib.sha1(f"{src[0]}|{src[1]}|{src[3]}|{size}".encode("utf-8", "surrogateescape")).hexdigest()[:24]
        out = os.path.join(self.covers_dir, key + ".jpg")
        if os.path.exists(out):
            return out
        with self._lock:
            lk = self._cover_locks.setdefault(key, threading.Lock())
        with lk:
            if os.path.exists(out):
                return out
            try:
                data = embedded_cover(src[2]) if src[0] == "e" else open(src[2], "rb").read()
                if not data:
                    return None
                im = Image.open(io.BytesIO(data))
                im.draft("RGB", (size * 2, size * 2))
                im = ImageOps.exif_transpose(im).convert("RGB")
                im = ImageOps.fit(im, (size, size), Image.LANCZOS, centering=(0.5, 0.5))
                tmp = out + ".tmp"
                im.save(tmp, "JPEG", quality=87, optimize=True, progressive=True)
                os.replace(tmp, out)
            except Exception as e:
                log.info("portada inválida en %s: %s", src[1], e)
                return None
            finally:
                self._cover_locks.pop(key, None)
        return out

    # -- estadísticas
    def played(self, tid):
        self.db().execute("""INSERT INTO stats(id,plays,last) VALUES(?,1,?)
            ON CONFLICT(id) DO UPDATE SET plays=plays+1, last=excluded.last""", (tid, time.time()))
        self.invalidate()

    def set_fav(self, tid, fav):
        self.db().execute("""INSERT INTO stats(id,fav) VALUES(?,?)
            ON CONFLICT(id) DO UPDATE SET fav=excluded.fav""", (tid, 1 if fav else 0))
        self.invalidate()

    # -- listas
    def playlists(self):
        db = self.db()
        out = []
        for p in db.execute("SELECT * FROM playlists ORDER BY updated DESC"):
            ids = [r["track_id"] for r in db.execute(
                "SELECT track_id FROM playlist_items WHERE playlist_id=? ORDER BY pos", (p["id"],))]
            out.append({"id": p["id"], "name": p["name"], "created": p["created"],
                        "updated": p["updated"], "items": ids})
        return out

    def playlist(self, pid):
        return next((p for p in self.playlists() if p["id"] == pid), None)

    def save_playlist(self, pid, name=None, items=None):
        db = self.db()
        now = time.time()
        with self._lock:
            db.execute("BEGIN")
            try:
                if pid is None:
                    cur = db.execute("INSERT INTO playlists(name,created,updated) VALUES(?,?,?)",
                                     ((name or "playlist")[:120], now, now))
                    pid = cur.lastrowid
                else:
                    if db.execute("SELECT 1 FROM playlists WHERE id=?", (pid,)).fetchone() is None:
                        db.execute("ROLLBACK")
                        return None
                    if name is not None:
                        db.execute("UPDATE playlists SET name=? WHERE id=?", (name[:120], pid))
                    db.execute("UPDATE playlists SET updated=? WHERE id=?", (now, pid))
                if items is not None:
                    db.execute("DELETE FROM playlist_items WHERE playlist_id=?", (pid,))
                    db.executemany("INSERT INTO playlist_items(playlist_id,pos,track_id) VALUES(?,?,?)",
                                   [(pid, i, str(t)[:32]) for i, t in enumerate(items[:20000])])
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return pid

    def delete_playlist(self, pid):
        db = self.db()
        db.execute("DELETE FROM playlist_items WHERE playlist_id=?", (pid,))
        db.execute("DELETE FROM playlists WHERE id=?", (pid,))
