"""Dominant poster colour for each anime, cached on disk.

The browser cannot read pixels from the AniList CDN reliably (the CDN does
not always send Access-Control-Allow-Origin, which taints the canvas), so
the colour is worked out here, once per title, and remembered in
anime_cover_colors.json. Cards then ask /api/accent/<slug>.

Pillow is imported lazily: if it is missing the endpoint answers null and
the front end keeps its genre-based colour, so nothing breaks.
"""
import io
import json
import os
import threading

import requests

from anime_data import anime_database

_DIR = os.path.dirname(os.path.abspath(__file__))
_CACHE_PATH = os.path.join(_DIR, "anime_cover_colors.json")

_lock = threading.Lock()
_cache = None
_failed = set()


def _load():
    global _cache
    if _cache is None:
        try:
            with open(_CACHE_PATH, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            _cache = data if isinstance(data, dict) else {}
        except Exception:
            _cache = {}
    return _cache


def _save():
    """Write the cache atomically so a killed process cannot leave a
    half-written JSON file behind."""
    tmp = _CACHE_PATH + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(_cache, fh)
        os.replace(tmp, _CACHE_PATH)
    except Exception:
        pass


def _hls_to_hex(h, l, s):
    import colorsys
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def _tune(r, g, b):
    """Keep the colour clearly coloured and mid-light, so it reads as an
    accent on white instead of a muddy or neon smear."""
    import colorsys
    h, l, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
    s = min(max(s, 0.45), 0.85)
    l = min(max(l, 0.40), 0.52)
    return _hls_to_hex(h, l, s)


def _colour_from_bytes(raw):
    """Pick the poster's loudest colour family, not its average.

    A plain average drifts to skin-tone brown on almost every poster (faces
    fill the frame), which made every card look the same. Bucketing by hue
    and keeping the strongest bucket keeps One Piece blue/red and Demon
    Slayer crimson instead of turning both beige."""
    import colorsys
    from PIL import Image

    img = Image.open(io.BytesIO(raw)).convert("RGB")
    img = img.resize((28, 36))

    bins = [[0.0, 0.0, 0.0, 0.0] for _ in range(12)]
    ar = ag = ab = an = 0

    for r, g, b in img.getdata():
        lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0
        if lum < 0.10 or lum > 0.95:
            continue
        ar += r
        ag += g
        ab += b
        an += 1

        mx, mn = max(r, g, b), min(r, g, b)
        sat = (mx - mn) / mx if mx else 0
        if sat < 0.22:
            continue

        h, _l, _s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
        idx = int(h * 12) % 12
        # weight by how colourful (and how bright) the pixel is
        w = sat * (0.35 + 0.65 * lum)
        bins[idx][0] += r * w
        bins[idx][1] += g * w
        bins[idx][2] += b * w
        bins[idx][3] += w

    best = max(bins, key=lambda row: row[3])
    if best[3] >= 8:
        return _tune(best[0] / best[3], best[1] / best[3], best[2] / best[3])
    if an >= 12:
        return _tune(ar / an, ag / an, ab / an)
    return None


def color_for_image_url(url):
    if not url:
        return None
    if "/cover/large/" in url:
        url = url.replace("/cover/large/", "/cover/medium/")
    try:
        resp = requests.get(
            url,
            timeout=8,
            headers={"User-Agent": "Otakul/1.0 (cover colour)"},
        )
        if resp.status_code != 200 or not resp.content:
            return None
        return _colour_from_bytes(resp.content)
    except Exception:
        return None


def color_for_slug(slug):
    """Hex colour for one anime slug, or None when it cannot be worked out."""
    if not slug:
        return None
    cache = _load()
    if slug in cache:
        return cache[slug] or None
    if slug in _failed:
        return None

    entry = anime_database.get(slug)
    if not isinstance(entry, dict):
        return None

    colour = color_for_image_url(entry.get("image") or "")
    if not colour:
        _failed.add(slug)
        return None

    with _lock:
        cache[slug] = colour
        _save()
    return colour
