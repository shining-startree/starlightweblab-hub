/* Image Local — core pipeline.
 *
 * Everything here runs in the tab. No fetch, no upload, no analytics:
 * the only network request the page can make is the licence check in
 * license.js, and that one sends a licence key, never an image.
 *
 * The module is a plain classic script (window.IL.core) so the page works
 * from a static host and from file:// in the tests. */
(function (global) {
  "use strict";

  const IL = (global.IL = global.IL || {});

  const FORMATS = {
    keep: { mime: null, ext: null, label: "Keep format" },
    webp: { mime: "image/webp", ext: "webp", label: "WebP" },
    jpeg: { mime: "image/jpeg", ext: "jpg", label: "JPEG" },
    png: { mime: "image/png", ext: "png", label: "PNG" },
  };
  const KNOWN_EXT = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/bmp": "bmp",
  };

  const LIMITS = {
    maxDimension: 12000, // canvas width or height ceiling we accept
    maxPixels: 80e6, // 80 MP: beyond this a phone will swap and stall
  };

  /* ---------- small helpers ---------- */

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  function toNumber(value) {
    if (value === "" || value === null || value === undefined) return null;
    const cleaned = String(value).replace(/[^0-9.\-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === "." || cleaned === "-.") return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return "—";
    if (n < 1024) return n + " B";
    const units = ["KB", "MB", "GB"];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return (v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + " " + units[i];
  }

  function percentSaved(inBytes, outBytes) {
    const a = Number(inBytes);
    const b = Number(outBytes);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return null;
    return Math.round(((a - b) / a) * 100);
  }

  function extensionOf(name) {
    const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ""));
    return m ? m[1].toLowerCase() : "";
  }

  function baseName(name) {
    const raw = String(name || "image").split(/[\\/]/).pop();
    const withoutExt = raw.replace(/\.[a-z0-9]{1,6}$/i, "");
    const clean = withoutExt
      .replace(/[^\p{L}\p{N}._-]+/gu, "-") // keep letters and digits in any script
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .toLowerCase();
    return clean || "image";
  }

  function extFor(format, originalName, originalType) {
    if (format === "keep") {
      return (
        extensionOf(originalName) ||
        KNOWN_EXT[String(originalType || "").toLowerCase()] ||
        "img"
      );
    }
    const f = FORMATS[format];
    return f && f.ext ? f.ext : "img";
  }

  /** outName("Holiday 01.JPG", "webp") -> "holiday-01.webp" */
  function outName(originalName, format, originalType, suffix) {
    const ext = extFor(format, originalName, originalType);
    const tail = suffix ? "-" + String(suffix).replace(/[^a-z0-9-]+/gi, "") : "";
    return baseName(originalName) + tail + "." + ext;
  }

  function mimeOf(format, originalType) {
    if (format === "keep") return String(originalType || "image/jpeg");
    const f = FORMATS[format];
    return f && f.mime ? f.mime : String(originalType || "image/jpeg");
  }

  function qualityValue(q) {
    const raw = toNumber(q);
    if (raw === null) return 0.82;
    const pct = raw > 1 ? raw : raw * 100; // accept 0.82 and 82
    return clamp(pct / 100, 0.2, 1);
  }

  /* ---------- sizing ---------- */

  function boxFit(srcW, srcH, boxW, boxH, fit) {
    const w = Math.max(1, Number(boxW) || 1);
    const h = Math.max(1, Number(boxH) || 1);
    const sx = w / srcW;
    const sy = h / srcH;
    let scale = fit === "cover" ? Math.max(sx, sy) : fit === "stretch" ? 0 : Math.min(sx, sy);
    if (fit === "stretch") {
      return { width: Math.round(w), height: Math.round(h), scale: Math.max(sx, sy) };
    }
    return { width: Math.max(1, Math.round(srcW * scale)), height: Math.max(1, Math.round(srcH * scale)), scale };
  }

  /**
   * resizeTarget(2000, 1500, { mode: "width", value: 1200, noUpscale: true })
   * modes: none | width | height | longest | percent | box
   */
  function resizeTarget(srcW, srcH, opts) {
    const o = opts || {};
    const w0 = Math.max(1, Math.round(Number(srcW) || 1));
    const h0 = Math.max(1, Math.round(Number(srcH) || 1));
    const noUpscale = o.noUpscale !== false;
    let out = { width: w0, height: h0, scale: 1 };

    if (o.mode === "width") {
      const v = toNumber(o.value);
      if (v && v > 0) out.scale = v / w0;
    } else if (o.mode === "height") {
      const v = toNumber(o.value);
      if (v && v > 0) out.scale = v / h0;
    } else if (o.mode === "longest") {
      const v = toNumber(o.value);
      const longest = Math.max(w0, h0);
      if (v && v > 0) out.scale = v / longest;
    } else if (o.mode === "percent") {
      const v = toNumber(o.value);
      if (v && v > 0) out.scale = v / 100;
    } else if (o.mode === "box") {
      const fitted = boxFit(w0, h0, o.boxW, o.boxH, o.fit || "contain");
      return { width: fitted.width, height: fitted.height, scale: fitted.scale };
    }

    if (noUpscale && out.scale > 1) out.scale = 1;
    out.width = Math.max(1, Math.round(w0 * out.scale));
    out.height = Math.max(1, Math.round(h0 * out.scale));
    return out;
  }

  function isTooLarge(w, h) {
    return w > LIMITS.maxDimension || h > LIMITS.maxDimension || w * h > LIMITS.maxPixels;
  }

  /* ---------- presets ---------- */

  const PRESETS = [
    /* Korean marketplaces first: these are the sizes a seller here actually
       has to hit, and no competitor ships them. `maxBytes` is the platform's
       own upload cap, so a preset can finish the job, not just resize. */
    { id: "smartstore", label: "네이버 스마트스토어 — 1000 × 1000, JPEG", boxW: 1000, boxH: 1000, format: "jpeg", quality: 90, fit: "pad", maxBytes: 10 * 1024 * 1024, note: "스마트스토어 대표 이미지 (1,000 px 정사각), 업로드 10 MB 이하" },
    { id: "coupang", label: "쿠팡 상품 — 1000 × 1000, JPEG", boxW: 1000, boxH: 1000, format: "jpeg", quality: 90, fit: "pad", maxBytes: 10 * 1024 * 1024, note: "쿠팡 대표 이미지 (1,000 px 정사각), 업로드 10 MB 이하" },
    { id: "amazon", label: "Amazon main — 2000 × 2000, JPEG", boxW: 2000, boxH: 2000, format: "jpeg", quality: 92, fit: "pad", note: "White background, product filling the frame" },
    { id: "shopify", label: "Shopify product — 2048 × 2048, WebP", boxW: 2048, boxH: 2048, format: "webp", quality: 82, fit: "contain", note: "Square product photo, no crop" },
    { id: "etsy", label: "Etsy listing — 2000 × 2000, JPEG", boxW: 2000, boxH: 2000, format: "jpeg", quality: 85, fit: "contain", note: "Etsy's recommended listing size" },
    { id: "blog", label: "Blog hero — 1600 × 900, WebP", boxW: 1600, boxH: 900, format: "webp", quality: 80, fit: "cover", note: "16:9 banner, centre crop" },
    { id: "og", label: "Social share card — 1200 × 630, JPEG", boxW: 1200, boxH: 630, format: "jpeg", quality: 82, fit: "cover", note: "Open Graph / Twitter card" },
    { id: "ig-post", label: "Instagram post — 1080 × 1080, JPEG", boxW: 1080, boxH: 1080, format: "jpeg", quality: 85, fit: "cover", note: "Square feed post" },
    { id: "ig-story", label: "Instagram story — 1080 × 1920, JPEG", boxW: 1080, boxH: 1920, format: "jpeg", quality: 85, fit: "cover", note: "9:16 story or reel cover" },
    { id: "yt-thumb", label: "YouTube thumbnail — 1280 × 720, JPEG", boxW: 1280, boxH: 720, format: "jpeg", quality: 88, fit: "cover", maxBytes: 2 * 1024 * 1024, note: "YouTube's 2 MB thumbnail cap, enforced" },
    { id: "email", label: "Email inline — 600 wide, WebP", boxW: 600, boxH: 100000, format: "webp", quality: 75, fit: "contain", note: "Width 600, height kept" },
  ];

  function presetList() {
    return PRESETS.map(function (p) {
      return Object.assign({}, p);
    });
  }

  function presetById(id) {
    for (let i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    return null;
  }

  /** Settings object for one preset applied to a source size. */
  function settingsForPreset(preset, srcW, srcH, noUpscale) {
    if (!preset) return null;
    return {
      format: preset.format,
      quality: preset.quality,
      resize: { mode: "box", boxW: preset.boxW, boxH: preset.boxH, fit: preset.fit },
      noUpscale: noUpscale !== false,
      width: srcW,
      height: srcH,
    };
  }

  /* ---------- watermark ---------- */

  const WATERMARK_POSITIONS = ["bottom-right", "bottom-left", "top-right", "top-left", "center", "tiled"];

  function watermarkLayout(w, h, position) {
    const size = Math.max(12, Math.round(Math.min(w, h) * 0.032));
    const pad = Math.round(size * 0.8);
    const pos = WATERMARK_POSITIONS.indexOf(position) >= 0 ? position : "bottom-right";
    const layout = { fontSize: size, angle: 0, align: "right", baseline: "alphabetic", x: w - pad, y: h - pad, tiled: false };
    if (pos === "bottom-left") {
      layout.align = "left";
      layout.x = pad;
    } else if (pos === "top-right") {
      layout.baseline = "top";
      layout.y = pad;
    } else if (pos === "top-left") {
      layout.align = "left";
      layout.baseline = "top";
      layout.x = pad;
      layout.y = pad;
    } else if (pos === "center") {
      layout.align = "center";
      layout.baseline = "middle";
      layout.x = Math.round(w / 2);
      layout.y = Math.round(h / 2);
    } else if (pos === "tiled") {
      layout.tiled = true;
      layout.angle = -30;
      layout.stepX = Math.round(Math.max(w, h) * 0.55);
      layout.stepY = Math.round(size * 7);
    }
    return layout;
  }

  function drawWatermark(ctx, w, h, text, position) {
    const label = String(text || "").trim();
    if (!label) return;
    const L = watermarkLayout(w, h, position);
    ctx.save();
    ctx.font = "600 " + L.fontSize + "px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.42)";
    ctx.strokeStyle = "rgba(4,14,28,0.30)";
    ctx.lineWidth = Math.max(1, L.fontSize * 0.06);
    ctx.textAlign = L.align;
    ctx.textBaseline = L.baseline;

    if (L.tiled) {
      ctx.translate(Math.round(w / 2), Math.round(h / 2));
      ctx.rotate((L.angle * Math.PI) / 180);
      const spanX = Math.ceil(w * 1.6);
      const spanY = Math.ceil(h * 1.6);
      for (let y = -spanY; y <= spanY; y += L.stepY) {
        for (let x = -spanX; x <= spanX; x += L.stepX) {
          ctx.strokeText(label, x, y);
          ctx.fillText(label, x, y);
        }
      }
    } else {
      ctx.strokeText(label, L.x, L.y);
      ctx.fillText(label, L.x, L.y);
    }
    ctx.restore();
  }

  /* ---------- decode / encode ---------- */

  const HEIC_NAME = /\.(heic|heif)$/i;

  function looksHeic(file) {
    const type = String((file && file.type) || "").toLowerCase();
    return HEIC_NAME.test(String((file && file.name) || "")) || type === "image/heic" || type === "image/heif";
  }

  /* iPhone photos: Chrome cannot open HEIC at all, so the decoder is a 1.35 MB
     script that is only fetched the first time a HEIC arrives. It carries its
     own libheif build, so the conversion still happens in the tab. */
  let heicLibPromise = null;
  const heicJpegCache = new WeakMap();

  function loadHeicLib() {
    if (typeof global.heic2any === "function") return Promise.resolve(global.heic2any);
    if (heicLibPromise) return heicLibPromise;
    heicLibPromise = new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      script.src = "vendor/heic2any.min.js";
      script.async = true;
      script.onload = function () {
        if (typeof global.heic2any === "function") resolve(global.heic2any);
        else reject(new Error("heic-decoder-unavailable"));
      };
      script.onerror = function () {
        reject(new Error("heic-decoder-unavailable"));
      };
      document.head.appendChild(script);
    });
    return heicLibPromise;
  }

  function heicToJpeg(file) {
    const cached = heicJpegCache.get(file);
    if (cached) return Promise.resolve(cached);
    return loadHeicLib().then(function (heic2any) {
      return heic2any({ blob: file, toType: "image/jpeg", quality: 0.94, multiple: false });
    }).then(function (out) {
      const blob = Array.isArray(out) ? out[0] : out;
      if (!blob || !blob.size) throw new Error("decode-failed");
      heicJpegCache.set(file, blob);
      return blob;
    });
  }

  async function decodeOnce(file) {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close: function () {
            if (bitmap.close) bitmap.close();
          },
        };
      } catch (err) {
        /* fall through to <img> for formats createImageBitmap refuses */
      }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise(function (resolve, reject) {
        const el = new Image();
        el.onload = function () {
          resolve(el);
        };
        el.onerror = function () {
          reject(new Error("decode-failed"));
        };
        el.src = url;
      });
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        close: function () {
          URL.revokeObjectURL(url);
        },
      };
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }

  async function decode(file) {
    try {
      return await decodeOnce(file);
    } catch (err) {
      if (!looksHeic(file)) throw err;
      /* A HEIC on a phone that can decode it natively already worked above;
         this is the Chrome path. Convert to JPEG, then decode that. */
      const jpeg = await heicToJpeg(file);
      const decoded = await decodeOnce(jpeg);
      decoded.heicConverted = true;
      return decoded;
    }
  }

  function makeCanvas(w, h) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) throw new Error("canvas-unavailable");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    return { canvas, ctx };
  }

  function toBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(
        function (blob) {
          if (!blob) reject(new Error("encode-failed"));
          else resolve(blob);
        },
        mime,
        quality
      );
    });
  }

  /* ---------- white / plain background removal ------------------------
     Deterministic, no model, no download: read the colour the edges agree on,
     flood-fill only the background that is connected to the border, and feather
     one pixel of the seam. A product shot on a white sweep comes out with a
     clean alpha channel; a busy photo is left alone (nothing matches the edge
     colour, so nothing is removed). */

  function dominantEdgeColour(data, w, h) {
    const counts = Object.create(null);
    const stepX = Math.max(1, Math.floor(w / 160));
    const stepY = Math.max(1, Math.floor(h / 160));
    function sample(x, y) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 8) return; // already transparent
      const r = data[i] >> 3;
      const g = data[i + 1] >> 3;
      const b = data[i + 2] >> 3;
      const key = (r << 10) | (g << 5) | b;
      counts[key] = (counts[key] || 0) + 1;
    }
    for (let x = 0; x < w; x += stepX) {
      sample(x, 0);
      sample(x, h - 1);
    }
    for (let y = 0; y < h; y += stepY) {
      sample(0, y);
      sample(w - 1, y);
    }
    let bestKey = -1;
    let bestCount = 0;
    Object.keys(counts).forEach(function (k) {
      if (counts[k] > bestCount) {
        bestCount = counts[k];
        bestKey = Number(k);
      }
    });
    if (bestKey < 0) return null;
    const r = ((bestKey >> 10) & 31) << 3;
    const g = ((bestKey >> 5) & 31) << 3;
    const b = (bestKey & 31) << 3;
    /* a photo with no single edge colour is not a cut-out: require the winner
       to cover at least a third of the sampled edge */
    let sampled = 0;
    Object.keys(counts).forEach(function (k) { sampled += counts[k]; });
    if (!sampled || bestCount / sampled < 0.34) return null;
    return [r, g, b];
  }

  function removePlainBackground(ctx, w, h, tolerance) {
    const image = ctx.getImageData(0, 0, w, h);
    const data = image.data;
    const bg = dominantEdgeColour(data, w, h);
    if (!bg) return { removed: 0, background: null };
    const pct = clamp(Number(tolerance) || 0, 0, 100);
    const tol = 18 + (pct / 100) * 80;           // colour distance on 0..441
    const feather = tol * 1.7;
    const total = w * h;
    const seen = new Uint8Array(total);
    const removed = new Uint8Array(total);
    const stack = new Int32Array(total);
    let sp = 0;

    function matches(i) {
      const p = i * 4;
      const dr = data[p] - bg[0];
      const dg = data[p + 1] - bg[1];
      const db = data[p + 2] - bg[2];
      return Math.sqrt(dr * dr + dg * dg + db * db) <= tol;
    }

    function seed(i) {
      if (i < 0 || i >= total || seen[i]) return;
      seen[i] = 1;
      if (data[i * 4 + 3] < 8 || matches(i)) stack[sp++] = i;
    }
    for (let x = 0; x < w; x++) {
      seed(x);
      seed((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      seed(y * w);
      seed(y * w + w - 1);
    }

    let count = 0;
    while (sp > 0) {
      const i = stack[--sp];
      if (removed[i]) continue;
      removed[i] = 1;
      data[i * 4 + 3] = 0;
      count++;
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0) seed(i - 1);
      if (x < w - 1) seed(i + 1);
      if (y > 0) seed(i - w);
      if (y < h - 1) seed(i + w);
    }

    /* one pixel of feather at the seam so the cut-out does not look like a
       knife edge against a new background */
    for (let i = 0; i < total; i++) {
      if (removed[i] || data[i * 4 + 3] < 8) continue;
      const x = i % w;
      const y = (i - x) / w;
      const nextToBg =
        (x > 0 && removed[i - 1]) ||
        (x < w - 1 && removed[i + 1]) ||
        (y > 0 && removed[i - w]) ||
        (y < h - 1 && removed[i + w]);
      if (!nextToBg) continue;
      const p = i * 4;
      const dr = data[p] - bg[0];
      const dg = data[p + 1] - bg[1];
      const db = data[p + 2] - bg[2];
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= feather) data[p + 3] = Math.max(0, Math.min(255, Math.round(255 * (dist / feather))));
    }

    ctx.putImageData(image, 0, 0);
    return { removed: count, background: bg };
  }

  /* ---------- one painted frame ---------- */

  /**
   * Where the pixels go for a given run.
   *
   *   contain / stretch : canvas is the fitted image, no crop (default)
   *   cover             : canvas is exactly the box, image scaled to cover and
   *                       cropped centrally (what a 16:9 banner preset means)
   *   pad               : canvas is exactly the box, image centred on white
   *                       (what a 1000 × 1000 marketplace slot means)
   */
  function paintPlan(srcW, srcH, settings, scaleFactor) {
    const r = settings.resize || { mode: "none" };
    const k = scaleFactor || 1;
    const noUpscale = settings.noUpscale !== false;
    if (r.mode === "box" && (r.fit === "cover" || r.fit === "pad")) {
      const boxW = Math.max(1, Math.round(Number(r.boxW) * k));
      const boxH = Math.max(1, Math.round(Number(r.boxH) * k));
      let scale = r.fit === "cover" ? Math.max(boxW / srcW, boxH / srcH) : Math.min(boxW / srcW, boxH / srcH);
      if (noUpscale && scale > 1) scale = 1;
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      return {
        width: boxW,
        height: boxH,
        pad: r.fit === "pad",
        draw: { x: Math.round((boxW - w) / 2), y: Math.round((boxH - h) / 2), w: w, h: h },
      };
    }
    const target = resizeTarget(srcW, srcH, Object.assign({ mode: "none" }, r));
    const w = Math.max(1, Math.round(target.width * k));
    const h = Math.max(1, Math.round(target.height * k));
    return { width: w, height: h, pad: false, draw: { x: 0, y: 0, w: w, h: h } };
  }

  function resolveMime(settings) {
    let mime = mimeOf(settings.format, settings.originalType);
    let switched = false;
    if (settings.removeBackground && mime === "image/jpeg") {
      /* JPEG has no alpha channel: asking for transparency in it would flatten
         the cut-out back onto white, so the output becomes PNG and says so. */
      mime = "image/png";
      switched = true;
    }
    return { mime: mime, switched: switched };
  }

  function paint(source, plan, settings, mime) {
    const width = plan.width;
    const height = plan.height;
    const made = makeCanvas(width, height);
    const canvas = made.canvas;
    const ctx = made.ctx;
    if (mime === "image/jpeg" || plan.pad) {
      /* JPEG has no alpha, and a padded slot is meant to be white: fill first
         instead of letting the canvas show black. */
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(source, plan.draw.x, plan.draw.y, plan.draw.w, plan.draw.h);

    let background = null;
    if (settings.removeBackground) {
      background = removePlainBackground(ctx, width, height, settings.bgTolerance);
    }

    if (settings.watermark && String(settings.watermark).trim()) {
      drawWatermark(ctx, width, height, settings.watermark, settings.watermarkPosition);
    }
    return { canvas: canvas, ctx: ctx, background: background };
  }

  /**
   * Renders one decoded source to the requested size/format.
   * Every image is drawn through a fresh canvas, which is also what
   * removes EXIF/GPS/XMP: the encoder writes pixels only.
   */
  async function render(source, srcW, srcH, settings) {
    const plan = paintPlan(srcW, srcH, settings, 1);
    if (isTooLarge(plan.width, plan.height)) {
      const err = new Error("too-large");
      err.detail = plan;
      throw err;
    }
    const resolved = resolveMime(settings);
    const painted = paint(source, plan, settings, resolved.mime);
    const quality = qualityValue(settings.quality);
    let blob;
    try {
      blob = await toBlob(painted.canvas, resolved.mime, quality);
    } finally {
      painted.canvas.width = painted.canvas.height = 1; // release the backing store
    }
    return {
      blob: blob,
      width: plan.width,
      height: plan.height,
      mime: resolved.mime,
      mimeSwitched: resolved.switched,
      quality: Math.round(quality * 100),
      scale: 1,
      attempts: 1,
      met: null,
      background: painted.background,
    };
  }

  /* ---------- fit to a byte target ------------------------------------
     The one thing Squoosh and TinyPNG both refuse to do: take the file down to
     a number the platform asks for. Quality is bisected first, and the pixels
     are only stepped down when quality alone cannot get there. Every attempt
     is a real encode of the real output, so the byte count that comes back is
     the byte count of the file you download. */

  const TARGET_SCALES = [1, 0.82, 0.68, 0.55, 0.45, 0.36, 0.29, 0.24];
  const MIN_TARGET_DIM = 64;
  const MAX_ENCODES = 16;

  async function encodeToTarget(source, srcW, srcH, settings, targetBytes) {
    const base = paintPlan(srcW, srcH, settings, 1);
    const resolved = resolveMime(settings);
    const startQ = qualityValue(settings.quality);
    const canQuality = resolved.mime !== "image/png";
    let attempts = 0;
    let last = null;

    async function tryAt(scale, quality) {
      const plan = paintPlan(srcW, srcH, settings, scale);
      const painted = paint(source, plan, settings, resolved.mime);
      attempts++;
      let blob;
      try {
        blob = await toBlob(painted.canvas, resolved.mime, quality);
      } finally {
        painted.canvas.width = painted.canvas.height = 1;
      }
      last = {
        blob: blob,
        width: plan.width,
        height: plan.height,
        mime: resolved.mime,
        mimeSwitched: resolved.switched,
        quality: Math.round(quality * 100),
        background: painted.background,
      };
      return last;
    }

    for (let s = 0; s < TARGET_SCALES.length; s++) {
      const scale = TARGET_SCALES[s];
      if (attempts >= MAX_ENCODES) break;

      let best = await tryAt(scale, startQ);
      if (best.blob.size <= targetBytes) return Object.assign(best, { scale: scale, attempts: attempts, met: true });
      if (!canQuality) continue; // PNG: the only lever is pixels
      if (best.width <= MIN_TARGET_DIM * 1.1 && best.height <= MIN_TARGET_DIM * 1.1) continue;

      let low = 0.28;
      const floorBlob = await tryAt(scale, low);
      if (floorBlob.blob.size > targetBytes) continue; // even the floor is too big — step the pixels down
      let bestQ = low;
      let bestBlob = floorBlob;
      let high = startQ;
      for (let i = 0; i < 5 && high - low > 0.04 && attempts < MAX_ENCODES; i++) {
        const mid = (low + high) / 2;
        const probe = await tryAt(scale, mid);
        if (probe.blob.size <= targetBytes) {
          low = mid;
          bestQ = mid;
          bestBlob = probe;
        } else {
          high = mid;
        }
      }
      return Object.assign(bestBlob, { quality: Math.round(bestQ * 100), scale: scale, attempts: attempts, met: true });
    }

    const fallback = last || (await tryAt(1, canQuality ? 0.28 : 1));
    return Object.assign(fallback, { attempts: attempts, met: false });
  }

  /** Full job for one File. Returns everything the row needs. */
  async function processFile(file, settings) {
    const started = Date.now();
    const perFile = Object.assign({}, settings, { originalType: file.type });
    const decoded = await decode(file);
    try {
      const origin = resizeTarget(decoded.width, decoded.height, { mode: "none" });
      const targetBytes = Number(settings.targetBytes) > 0 ? Number(settings.targetBytes) : 0;
      const out = targetBytes
        ? await encodeToTarget(decoded.source, decoded.width, decoded.height, perFile, targetBytes)
        : await render(decoded.source, decoded.width, decoded.height, perFile);
      return {
        blob: out.blob,
        name: outName(file.name, perFile.format, file.type),
        mime: out.mime,
        width: out.width,
        height: out.height,
        quality: out.quality,
        scale: out.scale,
        attempts: out.attempts,
        met: out.met,
        mimeSwitched: out.mimeSwitched,
        background: out.background || null,
        heicConverted: !!decoded.heicConverted,
        srcWidth: origin.width,
        srcHeight: origin.height,
        srcBytes: file.size,
        bytes: out.blob.size,
        ms: Date.now() - started,
      };
    } finally {
      decoded.close();
    }
  }

  /** Probe dimensions without keeping the bitmap. */
  async function probe(file) {
    const decoded = await decode(file);
    try {
      return { width: decoded.width, height: decoded.height, heicConverted: !!decoded.heicConverted };
    } finally {
      decoded.close();
    }
  }

  /* ---------- zip ---------- */

  function uniqueNames(items) {
    const seen = Object.create(null);
    return items.map(function (item) {
      let name = item.name;
      if (!seen[name]) {
        seen[name] = 1;
        return name;
      }
      const dot = name.lastIndexOf(".");
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      let n = seen[name];
      let candidate = stem + "-" + n + ext;
      while (seen[candidate]) {
        n++;
        candidate = stem + "-" + n + ext;
      }
      seen[name] = n + 1;
      seen[candidate] = 1;
      return candidate;
    });
  }

  async function makeZip(items) {
    const fflate = global.fflate;
    if (!fflate || typeof fflate.zip !== "function") throw new Error("zip-unavailable");
    const names = uniqueNames(items);
    const files = Object.create(null);
    for (let i = 0; i < items.length; i++) {
      const bytes = new Uint8Array(await items[i].blob.arrayBuffer());
      files[names[i]] = bytes;
    }
    return new Promise(function (resolve, reject) {
      fflate.zip(files, { level: 6 }, function (err, data) {
        if (err) reject(err);
        else resolve(new Blob([data], { type: "application/zip" }));
      });
    });
  }

  IL.core = {
    FORMATS,
    PRESETS,
    LIMITS,
    WATERMARK_POSITIONS,
    TARGET_SCALES,
    clamp,
    toNumber,
    formatBytes,
    percentSaved,
    extensionOf,
    baseName,
    extFor,
    outName,
    mimeOf,
    qualityValue,
    boxFit,
    resizeTarget,
    isTooLarge,
    presetList,
    presetById,
    settingsForPreset,
    watermarkLayout,
    drawWatermark,
    looksHeic,
    loadHeicLib,
    heicToJpeg,
    decode,
    resolveMime,
    removePlainBackground,
    render,
    encodeToTarget,
    processFile,
    probe,
    uniqueNames,
    makeZip,
  };
})(typeof window !== "undefined" ? window : globalThis);
