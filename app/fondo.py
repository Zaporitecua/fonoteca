"""Imagen de fondo personalizada.

Se revisa que sea de verdad una imagen, se vuelve a guardar (sin los metadatos del archivo
original) y, si tiene un fondo liso, se prepara también una versión recortada donde ese
fondo es transparente, para que en la página solo quede la figura delante del visual,
como el personaje de un anuncio. Vive en DATA_DIR/fondo y sobrevive a reinicios.
"""
import io
import json
import os
import time
from collections import Counter, deque

from PIL import Image, ImageChops, ImageFilter, ImageOps

from i18n import Msg

MAX_SIDE = 2400
MIN_SIDE = 200


class Fondo:
    def __init__(self, data_dir):
        self.dir = os.path.join(data_dir, "fondo")
        os.makedirs(self.dir, exist_ok=True)
        self.meta_path = os.path.join(self.dir, "meta.json")

    # -- estado
    def meta(self):
        try:
            with open(self.meta_path) as f:
                m = json.load(f)
            if os.path.exists(os.path.join(self.dir, m["file"])):
                return m
        except (OSError, ValueError, KeyError):
            pass
        return None

    def public(self):
        m = self.meta()
        if not m:
            return {"custom": False}
        quitar = bool(m.get("quitar")) and m.get("cut")
        return {"custom": True, "w": m["w"], "h": m["h"], "flat": bool(m.get("cut")),
                "color": m.get("color"), "quitar": bool(quitar), "v": m["v"],
                "url": f"api/fondo/img?v={m['v']}{'c' if quitar else ''}"}

    def image_path(self):
        m = self.meta()
        if not m:
            return None
        name = m["cut"] if (m.get("quitar") and m.get("cut")) else m["file"]
        return os.path.join(self.dir, name)

    # -- operaciones
    def save(self, data):
        try:
            im = Image.open(io.BytesIO(data))
            im.verify()
            im = Image.open(io.BytesIO(data))
            im.seek(0)
            im.load()
        except Exception:
            raise Msg("fondo.not_image")
        im = ImageOps.exif_transpose(im)
        if min(im.size) < MIN_SIDE:
            raise Msg("fondo.too_small", w=im.size[0], h=im.size[1], min=MIN_SIDE)
        im = im.convert("RGBA")
        if max(im.size) > MAX_SIDE:
            im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        self._clear_files()
        v = format(int(time.time() * 1000), "x")
        full = f"fondo-{v}.webp"
        im.save(os.path.join(self.dir, full), "WEBP", quality=90, method=4)
        cut_name, color = None, None
        flat = detect_flat(im)
        if flat:
            color = flat
            cut = remove_flat(im, flat)
            cut_name = f"fondo-{v}-cut.webp"
            cut.save(os.path.join(self.dir, cut_name), "WEBP", quality=90, method=4)
        m = {"file": full, "cut": cut_name, "w": im.size[0], "h": im.size[1],
             "color": "#%02x%02x%02x" % color if color else None, "quitar": bool(cut_name),
             "v": v}
        self._write(m)
        return self.public()

    def set_quitar(self, quitar):
        m = self.meta()
        if not m:
            raise Msg("fondo.no_custom")
        m["quitar"] = bool(quitar)
        self._write(m)
        return self.public()

    def delete(self):
        self._clear_files()
        try:
            os.remove(self.meta_path)
        except OSError:
            pass
        return self.public()

    def _write(self, m):
        tmp = self.meta_path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(m, f)
        os.replace(tmp, self.meta_path)

    def _clear_files(self):
        for f in os.listdir(self.dir):
            if f.startswith("fondo-"):
                try:
                    os.remove(os.path.join(self.dir, f))
                except OSError:
                    pass


# ------------------------------------------------------------- fondo liso ---
def _border(im, step):
    w, h = im.size
    px = im.load()
    pts = [(x, 0) for x in range(0, w, step)] + [(x, h - 1) for x in range(0, w, step)] + \
          [(0, y) for y in range(0, h, step)] + [(w - 1, y) for y in range(0, h, step)]
    return [px[p] for p in pts]


def detect_flat(im):
    """Si la orilla de la imagen es casi toda de un color, devuelve ese color."""
    small = im.copy()
    small.thumbnail((400, 400))
    border = _border(small, 2)
    opaque = [p for p in border if p[3] > 200]
    if len(opaque) < len(border) * 0.6:
        return None  # ya trae transparencia: no hay nada que quitar
    q = Counter((p[0] // 12, p[1] // 12, p[2] // 12) for p in opaque)
    (bucket, _), = q.most_common(1)
    near = [p for p in opaque if max(abs(p[0] // 12 - bucket[0]), abs(p[1] // 12 - bucket[1]),
                                     abs(p[2] // 12 - bucket[2])) <= 1]
    if len(near) < len(border) * 0.55:
        return None
    n = len(near)
    c = (sum(p[0] for p in near) // n, sum(p[1] for p in near) // n, sum(p[2] for p in near) // n)
    # que de verdad sea liso: poca variación entre los que se parecen
    spread = sum(max(abs(p[0] - c[0]), abs(p[1] - c[1]), abs(p[2] - c[2])) for p in near) / n
    return c if spread < 14 else None


def _closeness(rgb, color, lo, hi):
    """'L' donde 255 = igual al color de fondo y 0 = distinto."""
    diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, color))
    r, g, b = diff.split()
    d = ImageChops.lighter(ImageChops.lighter(r, g), b)
    return d.point(lambda v: 255 if v <= lo else 0 if v >= hi else int(255 * (hi - v) / (hi - lo)))


def remove_flat(im, color):
    """Vuelve transparente el fondo liso conectado con la orilla (no los huecos de adentro
    que casualmente sean del mismo color, como el blanco de los ojos)."""
    w, h = im.size
    rgb = im.convert("RGB")
    # 1) región conectada a la orilla, calculada en chiquito (rápido)
    sw = min(560, w)
    sh = max(1, round(h * sw / w))
    small = rgb.resize((sw, sh), Image.BILINEAR)
    sim = _closeness(small, color, 22, 40).point(lambda v: 1 if v > 127 else 0).tobytes()
    seen = bytearray(sw * sh)
    dq = deque()
    for x in range(sw):
        for y in (0, sh - 1):
            i = y * sw + x
            if sim[i] and not seen[i]:
                seen[i] = 1
                dq.append(i)
    for y in range(sh):
        for x in (0, sw - 1):
            i = y * sw + x
            if sim[i] and not seen[i]:
                seen[i] = 1
                dq.append(i)
    while dq:
        i = dq.popleft()
        x, y = i % sw, i // sw
        for j in ((i - 1) if x > 0 else -1, (i + 1) if x < sw - 1 else -1,
                  (i - sw) if y > 0 else -1, (i + sw) if y < sh - 1 else -1):
            if j >= 0 and sim[j] and not seen[j]:
                seen[j] = 1
                dq.append(j)
    region = Image.frombytes("L", (sw, sh), bytes(255 if s else 0 for s in seen))
    # la región se agranda un poco para que la orilla fina quede adentro
    region = region.filter(ImageFilter.MaxFilter(3)).resize((w, h), Image.BILINEAR)
    # 2) en tamaño completo, dentro de esa región solo se quita lo que se parece al color
    close = _closeness(rgb, color, 18, 64)
    remove = ImageChops.multiply(region, close)
    alpha = ImageChops.multiply(im.getchannel("A"), ImageChops.invert(remove))
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.6))  # orilla suave, sin dientes
    out = im.copy()
    out.putalpha(alpha)
    return out
