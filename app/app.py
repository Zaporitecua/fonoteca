"""Fonoteca: reproductor web para tu música, en un contenedor. Textos en i18n.py."""
import base64
import hashlib
import hmac
import json
import logging
import os
import posixpath
import re
import threading

from flask import Flask, Response, abort, g, jsonify, render_template, request, send_file

from fondo import Fondo
from i18n import Msg, client_bundle, pick_lang, tr
from library import AUDIO_EXT, DRIVE_SKIP, SKIP_DIRS, Library, read_lyrics
from media import MIME, Transcoder, needs_transcode, target_for

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"),
                    format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("fonoteca")

DATA_DIR = os.environ.get("DATA_DIR", "/data")
# Lo que el contenedor puede ver de tu equipo (HOST_DIR; en WSL /mnt = tus discos C:, D:...)
# está montado en solo lectura en HOST_MOUNT. La carpeta de música se elige desde la app.
HOST_DIR = posixpath.normpath(os.environ.get("HOST_DIR") or "/mnt")
HOST_MOUNT = os.environ.get("HOST_MOUNT", "/host")
DEFAULT_MUSIC = os.environ.get("MUSIC_DIR", "").strip()
NAME = os.environ.get("LIBRARY_NAME", "").strip()  # vacío = "Mi fonoteca" / "My fonoteca"
APP_USER = os.environ.get("APP_USER", "admin")
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
os.makedirs(DATA_DIR, exist_ok=True)

app = Flask(__name__)
MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "30"))
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_MB * 1024 * 1024
app.json.ensure_ascii = False


# ---------------------------------------------------------- rutas del equipo ---
def to_host(raw):
    """Acepta C:\\Users\\tú\\Music, C:/Users/..., /mnt/c/Users/... y devuelve la ruta del equipo."""
    p = (raw or "").strip().strip('"').strip("'")
    if not p:
        raise Msg("err.path_empty")
    m = re.match(r"^([A-Za-z]):(?:[\\/]+(.*))?$", p)
    if m:
        p = f"/mnt/{m.group(1).lower()}/" + (m.group(2) or "")
    p = p.replace("\\", "/")
    if not p.startswith("/"):
        raise Msg("err.path_relative")
    return posixpath.normpath(p)


def to_container(host):
    """Ruta del equipo -> ruta dentro del contenedor, sin salirse de lo montado."""
    base = HOST_DIR.rstrip("/")
    if base and host != base and not host.startswith(base + "/"):
        raise Msg("err.path_outside", base=display(HOST_DIR) or "/")
    rel = host[len(base):].lstrip("/")
    cont = posixpath.join(HOST_MOUNT, rel) if rel else HOST_MOUNT
    real, top = os.path.realpath(cont), os.path.realpath(HOST_MOUNT)
    if real != top and not real.startswith(top + "/"):
        raise Msg("err.path_link")
    return cont


def display(host):
    """/mnt/c/Users/ana/Music -> C:\\Users\\ana\\Music (como la ves en Windows)."""
    m = re.match(r"^/mnt/([a-z])(?:/(.*))?$", host or "")
    if m:
        return f"{m.group(1).upper()}:\\" + (m.group(2) or "").replace("/", "\\")
    return host or ""


lib = Library(DATA_DIR, NAME, os.environ.get("SCAN_INTERVAL", "120"))
tc = Transcoder(DATA_DIR, os.environ.get("TRANSCODE_CACHE_MB", "2048"),
                os.environ.get("TRANSCODE_JOBS", "2"))
fondo = Fondo(DATA_DIR)
state = {"library": None}  # carpeta de música, como ruta del equipo


def apply_library(raw):
    host = to_host(raw)
    cont = to_container(host)
    if not os.path.isdir(cont):
        raise FileNotFoundError(host)
    if not os.access(cont, os.R_OK | os.X_OK):
        raise PermissionError(host)
    lib.set_root(cont, host)
    state["library"] = host
    lib.meta_set("library", host)
    return host


def _initial_library():
    try:
        old = to_host(DEFAULT_MUSIC) if DEFAULT_MUSIC else None
    except ValueError:
        old = None
    if lib.migrate_v1(old):
        tc.clear()  # los ids cambiaron: las conversiones se rehacen cuando hagan falta
    initial = lib.meta_get("library") or DEFAULT_MUSIC
    if not initial:
        log.info("todavía no hay carpeta de música; elígela desde la app")
        return
    try:
        apply_library(initial)
    except (ValueError, OSError) as e:
        log.warning("no pude abrir la carpeta de música %r: %s", initial, e)
        try:
            state["library"] = to_host(initial)
        except ValueError:
            state["library"] = None


_initial_library()
lib.start()

# ------------------------------------------------------------------ ajustes ---
SETTINGS_PATH = os.path.join(DATA_DIR, "settings.json")
EDITIONS = ["auto", "auto-noche", "papel", "cobalto", "rosa", "lila", "limon", "cielo",
            "acero", "medianoche"]
DEFAULTS = {"edition": "auto", "visual": "halo", "intensity": 1.0, "quality": "auto",
            "rg": "track", "bg_mode": "figura", "bg_opacity": 1.0, "bg_side": "derecha",
            "lyrics": True}
CHOICES = {"edition": EDITIONS, "visual": ["halo", "aurora", "trama", "cresta", "apagado"],
           "quality": ["auto", "alta", "baja"], "rg": ["track", "album", "off"],
           "bg_mode": ["figura", "ambiente"], "bg_side": ["derecha", "centro", "izquierda"]}
_settings_lock = threading.Lock()


RENAMED = {"visual": {"disco": "cresta"}}  # modos que cambiaron de nombre o se reemplazaron


def load_settings():
    s = dict(DEFAULTS)
    try:
        with open(SETTINGS_PATH) as f:
            saved = json.load(f)
    except (OSError, ValueError):
        saved = {}
    for k, v in saved.items():
        if k not in DEFAULTS:
            continue
        v = RENAMED.get(k, {}).get(v, v)
        c = clean_setting(k, v)
        if c is not None:
            s[k] = c
    return s


def clean_setting(k, v):
    if k in CHOICES:
        return v if v in CHOICES[k] else None
    if k in ("intensity",):
        try:
            return max(0.2, min(2.0, float(v)))
        except (TypeError, ValueError):
            return None
    if k == "bg_opacity":
        try:
            return max(0.1, min(1.0, float(v)))
        except (TypeError, ValueError):
            return None
    if k == "lyrics":
        return bool(v)
    return None


# -------------------------------------------------------------- utilidades ---
def _static_version():
    h = hashlib.sha1()
    d = os.path.join(app.root_path, "static")
    for root, _, files in os.walk(d):
        for f in sorted(files):
            st = os.stat(os.path.join(root, f))
            h.update(f"{f}{st.st_mtime_ns}{st.st_size}".encode())
    return h.hexdigest()[:10]


STATIC_V = _static_version()


def lang():
    if "lang" not in g:
        g.lang = pick_lang(request)
    return g.lang


def t(key, **kw):
    return tr(lang(), key, **kw)


def msg(e):
    """Texto de un error para quien lo pidió, en su idioma."""
    return e.text(lang()) if isinstance(e, Msg) else str(e)


def _authorized():
    hdr = request.headers.get("Authorization", "")
    if not hdr.startswith("Basic "):
        return False
    try:
        u, _, p = base64.b64decode(hdr[6:]).decode("utf-8").partition(":")
    except Exception:
        return False
    return hmac.compare_digest(u, APP_USER) and hmac.compare_digest(p, APP_PASSWORD)


@app.before_request
def guard():
    if request.path == "/healthz":
        return None
    if APP_PASSWORD and not _authorized():
        return Response(t("err.auth"), 401, {"WWW-Authenticate": 'Basic realm="Fonoteca", charset="UTF-8"'})
    # Lo que cambia algo solo se acepta si trae el encabezado que pone app.js. Otra página
    # no puede agregarlo sin permiso del servidor (CORS), así que un sitio cualquiera no
    # puede, por ejemplo, cambiarte la carpeta o el fondo mientras tienes la fonoteca abierta.
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("X-Fonoteca") != "1":
        return err(t("err.csrf"), 403)
    return None


@app.after_request
def headers(resp):
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    if resp.mimetype == "text/html":
        resp.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
            "style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; "
            "connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'")
        resp.headers["Cache-Control"] = "no-cache"
    return resp


def err(text, code=400):
    return jsonify({"error": text}), code


def track_or_404(tid):
    row = lib.get(tid)
    if row is None or not lib.in_root(row["path"]):
        abort(404)
    return row


# ------------------------------------------------------------------- vistas ---
@app.get("/")
def index():
    lg = lang()
    resp = Response(render_template("index.html", lang=lg, t=t, i18n=client_bundle(lg), v=STATIC_V,
                                    name=NAME or tr(lg, "default_name")))
    resp.headers["Vary"] = "Cookie, Accept-Language"
    return resp


@app.get("/healthz")
def healthz():
    return "ok"


@app.get("/api/library")
def api_library():
    body, gz = lib.payload()
    etag = f'"lib-{lib.version}"'
    if request.headers.get("If-None-Match") == etag:
        return Response(status=304, headers={"ETag": etag})
    if "gzip" in request.headers.get("Accept-Encoding", ""):
        r = Response(gz, mimetype="application/json")
        r.headers["Content-Encoding"] = "gzip"
    else:
        r = Response(body, mimetype="application/json")
    r.headers["ETag"] = etag
    r.headers["Vary"] = "Accept-Encoding"
    r.headers["Cache-Control"] = "no-cache"
    return r


def library_info():
    host = state["library"]
    return {"library": display(host), "library_host": host or "", "chosen": bool(host),
            "ok": bool(host) and lib.status.get("root_ok", False),
            "host_dir": display(HOST_DIR) or HOST_DIR, "mounted": os.path.isdir(HOST_MOUNT)}


@app.get("/api/status")
def api_status():
    st = dict(lib.status)
    st["version"] = lib.version
    st.update(library_info())
    return jsonify(st)


@app.post("/api/rescan")
def api_rescan():
    lib.rescan()
    return jsonify({"ok": True})


@app.get("/api/info")
def api_info():
    n = lib.counts()
    return jsonify({"name": NAME, **library_info(), "tracks": n["c"],
                    "hours": round(n["d"] / 3600, 1), "gb": round(n["s"] / 1e9, 2),
                    "cache": tc.usage(), "status": lib.status})


@app.get("/api/carpeta")
def api_carpeta():
    return jsonify(library_info())


@app.put("/api/carpeta")
def api_carpeta_put():
    raw = str((request.get_json(silent=True) or {}).get("library") or "")
    try:
        host = apply_library(raw)
    except ValueError as e:
        return err(msg(e))
    except (FileNotFoundError, NotADirectoryError):
        return err(t("err.no_folder"), 404)
    except PermissionError:
        return err(t("err.no_perm"), 403)
    log.info("carpeta de música: %s", host)
    return jsonify(library_info())


@app.get("/api/fs")
def api_fs():
    """Explorador de carpetas del equipo (solo lectura) para elegir la de tu música."""
    if not os.path.isdir(HOST_MOUNT):
        return err(t("err.not_mounted"), 409)
    raw = request.args.get("path", "").strip()
    try:
        host = to_host(raw) if raw else HOST_DIR
        entries = list(os.scandir(to_container(host)))
    except ValueError as e:
        return err(msg(e))
    except (FileNotFoundError, NotADirectoryError):
        return err(t("err.no_folder"), 404)
    except PermissionError:
        return err(t("err.no_perm"), 403)
    except OSError as e:
        return err(t("err.read_folder", e=e.strerror))
    is_root = host == HOST_DIR
    at_drive = bool(re.match(r"^/mnt/[a-z]$|^/mnt$", host))
    dirs, songs = [], 0
    for e in entries:
        if e.name.startswith(".") or e.name in SKIP_DIRS or (at_drive and e.name in DRIVE_SKIP):
            continue
        try:
            if e.is_dir(follow_symlinks=False):
                dirs.append(e.name)
            elif os.path.splitext(e.name)[1].lower() in AUDIO_EXT:
                songs += 1
        except OSError:
            continue
    dirs.sort(key=lambda n: n.casefold())
    parent = None if is_root else posixpath.dirname(host)
    if parent is not None:
        base = HOST_DIR.rstrip("/")
        if base and parent != base and not parent.startswith(base + "/"):
            parent = None
    drives = is_root and HOST_DIR == "/mnt"

    def label(name):
        return f"{name.upper()}:" if drives and len(name) == 1 else name

    return jsonify(path=host, display=display(host) if not is_root else "", root=is_root,
                   drives=drives, parent=parent, songs=songs, current=(host == state["library"]),
                   dirs=[{"name": label(d), "path": posixpath.join(host, d)} for d in dirs])


@app.post("/api/cache/clear")
def api_cache_clear():
    tc.clear()
    return jsonify(tc.usage())


@app.get("/api/cover/<tid>")
def api_cover(tid):
    try:
        size = int(request.args.get("s", 320))
    except ValueError:
        size = 320
    p = lib.cover_file(tid, size)
    if not p:
        abort(404)
    r = send_file(p, mimetype="image/jpeg", conditional=True, max_age=31536000)
    r.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return r


@app.get("/api/stream/<tid>")
def api_stream(tid):
    row = track_or_404(tid)
    try:
        full = lib.full_path(row)
    except FileNotFoundError:
        return err(t("err.song_gone"), 404)
    if not os.path.exists(full):
        lib.rescan()
        return err(t("err.file_gone"), 404)
    if request.args.get("dl"):
        return send_file(full, as_attachment=True, download_name=row["file"], conditional=True)
    force = request.args.get("t") == "1"
    if not force and not needs_transcode(row):
        return send_file(full, mimetype=MIME.get(row["ext"], "application/octet-stream"),
                         conditional=True, max_age=0)
    try:
        out = tc.ensure(row, full)
    except Exception as e:
        log.warning("conversión fallida: %s", e)
        return err(msg(e), 500)
    mime = "audio/flac" if out.endswith(".flac") else "audio/mpeg"
    return send_file(out, mimetype=mime, conditional=True, max_age=0)


@app.post("/api/prepare/<tid>")
def api_prepare(tid):
    row = track_or_404(tid)
    try:
        started = tc.prepare(row, lib.full_path(row))
    except FileNotFoundError:
        abort(404)
    return jsonify({"transcode": needs_transcode(row), "started": started,
                    "target": target_for(row) if needs_transcode(row) else None})


@app.get("/api/lyrics/<tid>")
def api_lyrics(tid):
    row = track_or_404(tid)
    try:
        return jsonify(read_lyrics(lib.full_path(row)))
    except (OSError, FileNotFoundError):
        return jsonify({"text": "", "source": ""})


@app.post("/api/played/<tid>")
def api_played(tid):
    track_or_404(tid)
    lib.played(tid)
    return jsonify({"ok": True, "version": lib.version})


@app.post("/api/fav/<tid>")
def api_fav(tid):
    track_or_404(tid)
    lib.set_fav(tid, bool((request.get_json(silent=True) or {}).get("fav")))
    return jsonify({"ok": True, "version": lib.version})


# ------------------------------------------------------------------- listas ---
@app.get("/api/playlists")
def api_playlists():
    return jsonify(lib.playlists())


@app.post("/api/playlists")
def api_playlist_new():
    d = request.get_json(silent=True) or {}
    name = str(d.get("name") or "").strip() or t("pls.new")
    items = [str(i) for i in d.get("items") or []]
    pid = lib.save_playlist(None, name, items)
    return jsonify(lib.playlist(pid))


@app.put("/api/playlists/<int:pid>")
def api_playlist_put(pid):
    d = request.get_json(silent=True) or {}
    name = d.get("name")
    name = str(name).strip()[:120] if name is not None and str(name).strip() else None
    items = d.get("items")
    items = [str(i) for i in items] if isinstance(items, list) else None
    if lib.save_playlist(pid, name, items) is None:
        abort(404)
    return jsonify(lib.playlist(pid))


@app.post("/api/playlists/<int:pid>/add")
def api_playlist_add(pid):
    p = lib.playlist(pid)
    if p is None:
        abort(404)
    ids = [str(i) for i in (request.get_json(silent=True) or {}).get("ids") or []]
    lib.save_playlist(pid, None, p["items"] + ids)
    return jsonify(lib.playlist(pid))


@app.delete("/api/playlists/<int:pid>")
def api_playlist_del(pid):
    lib.delete_playlist(pid)
    return jsonify({"ok": True})


@app.get("/api/playlists/<int:pid>.m3u")
def api_playlist_m3u(pid):
    p = lib.playlist(pid)
    if p is None:
        abort(404)
    lines = ["#EXTM3U", f"#PLAYLIST:{p['name']}"]
    for tid in p["items"]:
        r = lib.get(tid)
        if r:
            name = f"{r['artist']} - {r['title']}" if r["artist"] else r["title"]
            lines.append(f"#EXTINF:{int(r['duration'] or 0)},{name}")
            lines.append(display(r["path"]))
    safe = "".join(c for c in p["name"] if c.isalnum() or c in " -_") or "lista"
    return Response("\n".join(lines) + "\n", mimetype="audio/x-mpegurl",
                    headers={"Content-Disposition": f'attachment; filename="{safe}.m3u"'})


# ------------------------------------------------------------------ ajustes ---
@app.get("/api/settings")
def api_settings():
    return jsonify(load_settings())


@app.put("/api/settings")
def api_settings_put():
    d = request.get_json(silent=True) or {}
    with _settings_lock:
        s = load_settings()
        for k, v in d.items():
            if k in DEFAULTS:
                c = clean_setting(k, v)
                if c is not None:
                    s[k] = c
        tmp = SETTINGS_PATH + ".tmp"
        with open(tmp, "w") as f:
            json.dump(s, f)
        os.replace(tmp, SETTINGS_PATH)
    return jsonify(s)


# -------------------------------------------------------------------- fondo ---
@app.get("/api/fondo")
def api_fondo():
    return jsonify(fondo.public())


@app.post("/api/fondo")
def api_fondo_post():
    f = request.files.get("imagen")
    if f is None:
        return err(t("err.no_image"))
    try:
        return jsonify(fondo.save(f.read()))
    except Msg as e:
        return err(msg(e))


@app.put("/api/fondo")
def api_fondo_put():
    try:
        return jsonify(fondo.set_quitar(bool((request.get_json(silent=True) or {}).get("quitar"))))
    except Msg as e:
        return err(msg(e))


@app.delete("/api/fondo")
def api_fondo_delete():
    return jsonify(fondo.delete())


@app.get("/api/fondo/img")
def api_fondo_img():
    p = fondo.image_path()
    if not p:
        abort(404)
    r = send_file(p, mimetype="image/webp", conditional=True)
    r.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return r


@app.errorhandler(413)
def too_big(_):
    return err(t("err.too_big", mb=MAX_UPLOAD_MB), 413)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080, threaded=True)
