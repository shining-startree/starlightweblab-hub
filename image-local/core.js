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
    { id: "shopify", label: "Shopify product — 2048 × 2048, WebP", boxW: 2048, boxH: 2048, format: "webp", quality: 82, fit: "contain", note: "Square product photo, no crop" },
    { id: "etsy", label: "Etsy listing — 2000 × 2000, JPEG", boxW: 2000, boxH: 2000, format: "jpeg", quality: 85, fit: "contain", note: "Etsy's recommended listing size" },
    { id: "blog", label: "Blog hero — 1600 × 900, WebP", boxW: 1600, boxH: 900, format: "webp", quality: 80, fit: "cover", note: "16:9 banner, centre crop" },
    { id: "og", label: "Social share card — 1200 × 630, JPEG", boxW: 1200, boxH: 630, format: "jpeg", quality: 82, fit: "cover", note: "Open Graph / Twitter card" },
    { id: "ig-post", label: "Instagram post — 1080 × 1080, JPEG", boxW: 1080, boxH: 1080, format: "jpeg", quality: 85, fit: "cover", note: "Square feed post" },
    { id: "ig-story", label: "Instagram story — 1080 × 1920, JPEG", boxW: 1080, boxH: 1920, format: "jpeg", quality: 85, fit: "cover", note: "9:16 story or reel cover" },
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

  async function decode(file) {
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

  /**
   * Renders one decoded source to the requested size/format.
   * Every image is drawn through a fresh canvas, which is also what
   * removes EXIF/GPS/XMP: the encoder writes pixels only.
   */
  async function render(source, srcW, srcH, settings) {
    const target = resizeTarget(srcW, srcH, Object.assign({ mode: "none" }, settings.resize));
    if (isTooLarge(target.width, target.height)) {
      const err = new Error("too-large");
      err.detail = target;
      throw err;
    }
    const mime = mimeOf(settings.format, settings.originalType);
    const { canvas, ctx } = makeCanvas(target.width, target.height);

    if (mime === "image/jpeg") {
      ctx.fillStyle = "#ffffff"; // JPEG has no alpha: flatten instead of black
      ctx.fillRect(0, 0, target.width, target.height);
    }
    ctx.drawImage(source, 0, 0, target.width, target.height);

    if (settings.watermark && String(settings.watermark).trim()) {
      drawWatermark(ctx, target.width, target.height, settings.watermark, settings.watermarkPosition);
    }

    const blob = await toBlob(canvas, mime, qualityValue(settings.quality));
    canvas.width = canvas.height = 1; // release the backing store
    return { blob: blob, width: target.width, height: target.height, mime: mime };
  }

  /** Full job for one File. Returns everything the row needs. */
  async function processFile(file, settings) {
    const started = Date.now();
    const perFile = Object.assign({}, settings, { originalType: file.type });
    const decoded = await decode(file);
    try {
      const origin = resizeTarget(decoded.width, decoded.height, { mode: "none" });
      const out = await render(decoded.source, decoded.width, decoded.height, perFile);
      return {
        blob: out.blob,
        name: outName(file.name, perFile.format, file.type),
        mime: out.mime,
        width: out.width,
        height: out.height,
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
      return { width: decoded.width, height: decoded.height };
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
    decode,
    render,
    processFile,
    probe,
    uniqueNames,
    makeZip,
  };
})(typeof window !== "undefined" ? window : globalThis);
