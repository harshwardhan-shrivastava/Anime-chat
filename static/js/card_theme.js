/* ==========================================================
   OTAKUL — CARD COLOUR + 3D TILT (works in the dark and light skins)
   - Asks /api/accent/<slug> for the poster's own dominant colour
     (computed once server-side, see cover_colors.py) and sets
     --accent / --accent-ink / --accent-soft / --accent-wash /
     --accent-shadow, so each card wears its anime's colour.
   - Until that answer lands — and if it never does — the card gets
     a colour taken from the show's first genre, so no card is grey.
   - Tilts the card in 3D under the cursor and presses it on click.
   Costs nothing until a card is near the viewport, and the colour
   is remembered in localStorage so it is fetched once per title.
   ========================================================== */
(function () {
    "use strict";

    var CACHE_KEY = "otakul.cardAccent.v2";
    var reduceMotion = window.matchMedia("(prefers-reduced-motion:reduce)").matches;

    // The 3D tilt is for a computer only: a wide screen with a real mouse.
    // A phone or a tablet keeps flat cards, and this rule follows a resize
    // or a rotation, so a tablet turned to the side still stays flat.
    var desktop = window.matchMedia("(min-width:821px) and (hover:hover) and (pointer:fine)");

    function tiltAllowed() {
        return desktop.matches && !reduceMotion;
    }

    var cache = {};
    try {
        cache = JSON.parse(window.localStorage.getItem(CACHE_KEY) || "{}") || {};
    } catch (e) {
        cache = {};
    }

    var dirty = false;
    var saveTimer = 0;

    function saveCache() {
        if (!dirty) return;
        dirty = false;
        try {
            window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
        } catch (e) { /* private mode: colours just re-fetch next visit */ }
    }

    function saveSoon() {
        dirty = true;
        if (saveTimer) return;
        saveTimer = window.setTimeout(function () {
            saveTimer = 0;
            saveCache();
        }, 1500);
    }

    /* ---------- colour helpers ---------- */

    function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }

    function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b);
        var h = 0, s = 0, l = (max + min) / 2;
        var d = max - min;
        if (d) {
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
            else if (max === g) h = ((b - r) / d + 2) / 6;
            else h = ((r - g) / d + 4) / 6;
        }
        return [h * 360, s, l];
    }

    function hslToRgb(h, s, l) {
        h = ((h % 360) + 360) % 360 / 360;
        if (!s) {
            var v = Math.round(l * 255);
            return [v, v, v];
        }
        var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        var p = 2 * l - q;
        function hue(t) {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        }
        return [
            Math.round(hue(h + 1 / 3) * 255),
            Math.round(hue(h) * 255),
            Math.round(hue(h - 1 / 3) * 255)
        ];
    }

    function toHex(rgb) {
        return "#" + rgb.map(function (n) {
            var s = clamp(Math.round(n), 0, 255).toString(16);
            return s.length === 1 ? "0" + s : s;
        }).join("");
    }

    function rgba(hex, alpha) {
        var r = parseInt(hex.slice(1, 3), 16);
        var g = parseInt(hex.slice(3, 5), 16);
        var b = parseInt(hex.slice(5, 7), 16);
        return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
    }

    // Text on white needs to be darker than the accent itself.
    function ink(hex) {
        var hsl = rgbToHsl(
            parseInt(hex.slice(1, 3), 16),
            parseInt(hex.slice(3, 5), 16),
            parseInt(hex.slice(5, 7), 16)
        );
        return toHex(hslToRgb(hsl[0], clamp(hsl[1], 0.45, 0.8), clamp(hsl[2] * 0.62, 0.24, 0.40)));
    }

    // A lighter version of the accent, for text on dark panels.
    function lighten(hex) {
        var hsl = rgbToHsl(
            parseInt(hex.slice(1, 3), 16),
            parseInt(hex.slice(3, 5), 16),
            parseInt(hex.slice(5, 7), 16)
        );
        return toHex(hslToRgb(hsl[0], clamp(hsl[1], 0.45, 0.8), clamp(hsl[2] + 0.26, 0.62, 0.78)));
    }

    function apply(card, hex) {
        if (!hex) return;
        card.style.setProperty("--accent", hex);
        card.style.setProperty("--accent-rgb",
            parseInt(hex.slice(1, 3), 16) + ", " +
            parseInt(hex.slice(3, 5), 16) + ", " +
            parseInt(hex.slice(5, 7), 16));
        card.style.setProperty("--accent-ink", ink(hex));
        card.style.setProperty("--accent-light", lighten(hex));
    }

    /* ---------- colour while the poster colour is unknown ---------- */

    var GENRES = [
        ["slice of life", "#0f766e"],
        ["psychological", "#312e81"],
        ["supernatural", "#4338ca"],
        ["adventure", "#b45309"],
        ["thriller", "#334155"],
        ["mystery", "#4c1d95"],
        ["romance", "#be185d"],
        ["comedy", "#c2880a"],
        ["fantasy", "#7c3aed"],
        ["action", "#b3382c"],
        ["horror", "#7f1d1d"],
        ["sports", "#c2410c"],
        ["sci-fi", "#0e7490"],
        ["isekai", "#7e22ce"],
        ["music", "#9d174d"],
        ["mecha", "#075985"],
        ["drama", "#6d28d9"]
    ];

    function hashColor(seed) {
        var h = 0;
        for (var i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
        return toHex(hslToRgb(Math.abs(h) % 360, 0.48, 0.50));
    }

    function genreColor(card) {
        var node = card.querySelector(".anime-description, .pick-genres");
        var text = node ? node.textContent.toLowerCase() : "";
        for (var i = 0; i < GENRES.length; i++) {
            if (text.indexOf(GENRES[i][0]) !== -1) return GENRES[i][1];
        }
        return null;
    }

    /* ---------- per-card colour ---------- */

    function slugOf(card) {
        var key = card.getAttribute("data-slug");
        if (!key) {
            var link = card.querySelector('a[href^="/anime/"]');
            if (link) {
                key = link.getAttribute("href").split("/anime/")[1].split(/[?#/]/)[0];
            }
        }
        return key || "";
    }

    var pending = [];
    var pumping = false;

    function pump() {
        if (pumping) return;
        pumping = true;
        var step = function () {
            var job = pending.shift();
            if (!job) {
                pumping = false;
                return;
            }
            job();
            (window.requestIdleCallback || function (fn) { setTimeout(fn, 60); })(step, { timeout: 900 });
        };
        step();
    }

    function colorCard(card) {
        if (card.__otaAccent) return;
        card.__otaAccent = true;

        var key = slugOf(card);
        var seed = key || (card.textContent || "").trim().slice(0, 40) || "otakul";

        // Paint something sensible immediately, then correct it.
        apply(card, (key && cache[key]) || genreColor(card) || hashColor(seed));
        if (!key || cache[key]) return;

        window.fetch("/api/accent/" + encodeURIComponent(key), {
            credentials: "same-origin",
            headers: { "Accept": "application/json" }
        }).then(function (res) {
            return res.ok ? res.json() : null;
        }).then(function (data) {
            if (!data || !data.color) return;
            cache[key] = data.color;
            if (card.isConnected) apply(card, data.color);
            saveSoon();
        }).catch(function () { /* keep the genre colour */ });
    }

    /* ---------- watch cards as they appear (incl. "Load More") ---------- */

    var io = null;
    if ("IntersectionObserver" in window) {
        io = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                io.unobserve(entry.target);
                pending.push(function () { colorCard(entry.target); });
            });
            pump();
        }, { rootMargin: "400px 0px" });
    }

    function register(card) {
        if (card.__otaWatched) return;
        card.__otaWatched = true;

        // Give each card its own slow float, so a grid never moves in step.
        // A negative delay starts it part-way through, not all at once.
        card.style.setProperty("--idle-dur", (6.5 + Math.random() * 3).toFixed(2) + "s");
        card.style.setProperty("--idle-delay", (-Math.random() * 6).toFixed(2) + "s");

        if (io) io.observe(card);
        else pending.push(function () { colorCard(card); });
    }

    function scan(root) {
        var cards = (root || document).querySelectorAll(".anime-card, .pick-card");
        Array.prototype.forEach.call(cards, register);
    }

    scan(document);
    pump();

    if ("MutationObserver" in window) {
        var mo = new MutationObserver(function (records) {
            var added = false;
            records.forEach(function (rec) {
                Array.prototype.forEach.call(rec.addedNodes, function (node) {
                    if (node.nodeType !== 1) return;
                    if (node.matches && node.matches(".anime-card, .pick-card")) {
                        register(node);
                        added = true;
                    } else if (node.querySelector) {
                        var inner = node.querySelectorAll(".anime-card, .pick-card");
                        if (inner.length) {
                            Array.prototype.forEach.call(inner, register);
                            added = true;
                        }
                    }
                });
            });
            if (added) pump();
        });
        mo.observe(document.body, { childList: true, subtree: true });
    }

    /* ---------- 3D tilt + press ---------- */

    var active = null;
    var frame = 0;
    var last = null;

    function paint() {
        frame = 0;
        if (!active || !last) return;
        var rect = active.getBoundingClientRect();
        var px = clamp((last.clientX - rect.left) / rect.width, 0, 1);
        var py = clamp((last.clientY - rect.top) / rect.height, 0, 1);
        active.style.setProperty("--ry", ((px - 0.5) * 7).toFixed(2) + "deg");
        active.style.setProperty("--rx", ((0.5 - py) * 7).toFixed(2) + "deg");
        active.style.setProperty("--gx", (px * 100).toFixed(1) + "%");
        active.style.setProperty("--gy", (py * 100).toFixed(1) + "%");
    }

    function cardFrom(target) {
        return target && target.closest
            ? target.closest(".anime-card, .pick-card")
            : null;
    }

    function settle(card) {
        if (!card) return;
        card.style.removeProperty("--rx");
        card.style.removeProperty("--ry");
        card.style.removeProperty("--gx");
        card.style.removeProperty("--gy");
    }

    document.addEventListener("pointermove", function (e) {
        if (!tiltAllowed()) return;
        var card = cardFrom(e.target);
        if (card !== active) {
            settle(active);
            active = card;
        }
        if (!active) return;
        last = e;
        if (!frame) frame = window.requestAnimationFrame(paint);
    }, { passive: true });

    document.addEventListener("pointerdown", function (e) {
        if (!tiltAllowed()) return;
        var card = cardFrom(e.target);
        if (card) card.classList.add("is-pressed");
    }, { passive: true });

    function release() {
        var pressed = document.querySelectorAll(".anime-card.is-pressed, .pick-card.is-pressed");
        Array.prototype.forEach.call(pressed, function (card) {
            card.classList.remove("is-pressed");
        });
    }

    // Back to a phone width or a touch screen: drop any tilt in progress.
    function stopTilt() {
        settle(active);
        active = null;
        last = null;
        release();
    }

    if (desktop.addEventListener) desktop.addEventListener("change", stopTilt);

    document.addEventListener("pointerup", release, { passive: true });
    document.addEventListener("pointercancel", release, { passive: true });
    document.addEventListener("pointerleave", function () {
        settle(active);
        active = null;
        last = null;
    }, { passive: true });
    window.addEventListener("blur", release);

    window.addEventListener("pagehide", saveCache);
    window.addEventListener("orientationchange", stopTilt);
    document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "hidden") saveCache();
    });
})();
