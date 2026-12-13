/* Image Local — the page wiring.
 *
 * One queue, one worker: each file is decoded, drawn, encoded and released
 * before the next starts, so a 300-photo batch never holds 300 bitmaps.
 * Changing a setting bumps the batch version and re-queues everything. */
(function () {
  "use strict";

  const core = window.IL.core;
  const license = window.IL.license;

  const $ = function (id) {
    return document.getElementById(id);
  };

  const el = {
    dropzone: $("dropzone"),
    fileInput: $("fileInput"),
    pickBtn: $("pickBtn"),
    clearBtn: $("clearBtn"),
    convertBtn: $("convertBtn"),
    zipBtn: $("zipBtn"),
    zipLock: $("zipLock"),
    zipUpsell: $("zipUpsell"),
    zipUpsellBuy: $("zipUpsellBuy"),
    zipUpsellKey: $("zipUpsellKey"),
    zipUpsellClose: $("zipUpsellClose"),
    fileList: $("fileList"),
    emptyState: $("emptyState"),
    summary: $("summary"),
    sumCount: $("sumCount"),
    sumIn: $("sumIn"),
    sumOut: $("sumOut"),
    sumSave: $("sumSave"),
    sumSaveWrap: $("sumSaveWrap"),
    sumState: $("sumState"),
    heicHint: $("heicHint"),
    preset: $("preset"),
    presetField: $("presetField"),
    presetTag: $("presetTag"),
    presetHint: $("presetHint"),
    presetName: $("presetName"),
    savePresetBtn: $("savePresetBtn"),
    deletePresetBtn: $("deletePresetBtn"),
    format: $("format"),
    quality: $("quality"),
    qualityOut: $("qualityOut"),
    resizeMode: $("resizeMode"),
    resizeValueWrap: $("resizeValueWrap"),
    resizeValue: $("resizeValue"),
    resizeValueLabel: $("resizeValueLabel"),
    noUpscale: $("noUpscale"),
    watermark: $("watermark"),
    watermarkPos: $("watermarkPos"),
    watermarkField: $("watermarkField"),
    watermarkTag: $("watermarkTag"),
    proBadge: $("proBadge"),
    runHint: $("runHint"),
    licenseInput: $("licenseInput"),
    activateBtn: $("activateBtn"),
    licenseMsg: $("licenseMsg"),
    licenseRow: $("licenseRow"),
    licenseCopy: $("licenseCopy"),
    proActive: $("proActive"),
    deactivateBtn: $("deactivateBtn"),
    targetSize: $("targetSize"),
    targetCustomWrap: $("targetCustomWrap"),
    targetCustom: $("targetCustom"),
    targetHint: $("targetHint"),
    bgRemove: $("bgRemove"),
    bgTolWrap: $("bgTolWrap"),
    bgTolerance: $("bgTolerance"),
    bgTolOut: $("bgTolOut"),
    compare: $("compare"),
    compareStage: $("compareStage"),
    cmpBeforeImg: $("cmpBeforeImg"),
    cmpAfterImg: $("cmpAfterImg"),
    cmpHandle: $("cmpHandle"),
    compareName: $("compareName"),
    compareStats: $("compareStats"),
  };

  const CUSTOM_KEY = "imagelocal.presets";
  const state = {
    files: [],
    version: 0,
    queue: [],
    working: false,
    pro: license.isPro(),
    customPresets: loadCustomPresets(),
    reconvertTimer: null,
    selected: null,
  };

  /* ---------------- custom presets ---------------- */

  function loadCustomPresets() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(CUSTOM_KEY) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw
        .filter(function (p) {
          if (!p || typeof p.id !== "string") return false;
          if (p.resize && p.resize.mode) return true;
          return p.boxW > 0 && p.boxH > 0;
        })
        .slice(0, 12);
    } catch (err) {
      return [];
    }
  }

  function saveCustomPresets() {
    try {
      window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(state.customPresets));
    } catch (err) {
      /* private mode: presets last for the session only */
    }
  }

  function allPresets() {
    return core.presetList().concat(
      state.customPresets.map(function (p) {
        return Object.assign({}, p, { custom: true });
      })
    );
  }

  function fillPresetOptions(selected) {
    const list = allPresets();
    const keep = selected !== undefined ? selected : el.preset.value;
    el.preset.innerHTML = "";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "None — set size by hand";
    el.preset.appendChild(none);
    const builtin = document.createElement("optgroup");
    builtin.label = "Platform sizes";
    list
      .filter(function (p) {
        return !p.custom;
      })
      .forEach(function (p) {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = p.label;
        builtin.appendChild(opt);
      });
    el.preset.appendChild(builtin);
    if (state.customPresets.length) {
      const mine = document.createElement("optgroup");
      mine.label = "My presets";
      list
        .filter(function (p) {
          return p.custom;
        })
        .forEach(function (p) {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent = p.label;
          mine.appendChild(opt);
        });
      el.preset.appendChild(mine);
    }
    el.preset.value = keep && allPresets().some(function (p) { return p.id === keep; }) ? keep : "";
  }

  /* ---------------- settings ---------------- */

  function activePreset() {
    const id = el.preset.value;
    if (!id) return null;
    const list = allPresets();
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function presetResize(preset) {
    if (!preset) return null;
    if (preset.resize) return Object.assign({}, preset.resize);
    return { mode: "box", boxW: preset.boxW, boxH: preset.boxH, fit: preset.fit || "contain" };
  }

  function currentSettings() {
    const preset = activePreset();
    const resize = preset
      ? presetResize(preset)
      : { mode: el.resizeMode.value, value: el.resizeValue.value };
    return {
      format: preset ? preset.format : el.format.value,
      quality: preset ? preset.quality : Number(el.quality.value),
      resize: resize,
      noUpscale: el.noUpscale.checked,
      watermark: state.pro ? el.watermark.value : "",
      watermarkPosition: el.watermarkPos.value,
      preset: preset ? preset.id : "",
      targetBytes: targetBytesFor(preset),
      removeBackground: !!el.bgRemove.checked,
      bgTolerance: Number(el.bgTolerance.value),
    };
  }

  /** The byte ceiling for this run: a preset's platform cap wins over the menu. */
  function targetBytesFor(preset) {
    if (preset && preset.maxBytes) return preset.maxBytes;
    const choice = el.targetSize.value;
    if (choice === "custom") {
      const kb = Number(el.targetCustom.value);
      return kb > 0 ? Math.round(kb * 1024) : 0;
    }
    return choice ? Number(choice) : 0;
  }

  function syncControlsToPreset() {
    const preset = activePreset();
    const manual = !preset;
    el.format.disabled = !manual;
    el.quality.disabled = !manual;
    el.resizeMode.disabled = !manual;
    el.resizeValue.disabled = !manual;
    el.noUpscale.disabled = !manual;
    el.resizeValueWrap.hidden = !manual || el.resizeMode.value === "none";
    el.deletePresetBtn.hidden = !(preset && preset.custom);
    const cappedByPreset = !!(preset && preset.maxBytes);
    el.targetSize.disabled = cappedByPreset;
    el.targetCustom.disabled = cappedByPreset;
    el.targetCustomWrap.hidden = cappedByPreset || el.targetSize.value !== "custom";
    el.targetHint.textContent = cappedByPreset
      ? "This preset carries the platform's own upload cap — the file is fitted to " +
        core.formatBytes(preset.maxBytes) + " automatically."
      : el.targetSize.value
        ? "Quality is searched until the file fits; if it still does not, the pixels come down and the result says which one changed."
        : "Pick a size and the tool re-encodes until the real file fits. Off means the quality slider decides.";
    if (preset) {
      el.format.value = preset.format;
      el.quality.value = preset.quality;
      el.qualityOut.textContent = preset.quality;
      el.presetHint.textContent =
        preset.label + " — " + (preset.note || "saved in this browser") + (preset.fit === "cover" ? ", centre crop" : "");
    } else {
      el.presetHint.textContent =
        "Shopify, Etsy, blog hero, social card, Instagram and email sizes, applied in one choice.";
    }
    const labels = { longest: "Longest side (px)", width: "Width (px)", height: "Height (px)", percent: "Percent (%)" };
    el.resizeValueLabel.textContent = labels[el.resizeMode.value] || "Pixels";
  }

  function syncTargetControls() {
    const preset = activePreset();
    const capped = !!(preset && preset.maxBytes);
    el.targetCustomWrap.hidden = capped || el.targetSize.value !== "custom";
    el.targetSize.disabled = capped;
    el.targetCustom.disabled = capped;
  }

  /* ---------------- rendering ---------------- */

  function fileRow(entry) {
    const li = document.createElement("li");
    li.className = "file-row";
    li.dataset.id = entry.id;
    li.innerHTML =
      '<div class="thumb" aria-hidden="true"></div>' +
      '<div class="file-main">' +
      '<div class="file-name"></div>' +
      '<div class="file-meta"></div>' +
      "</div>" +
      '<div class="file-actions">' +
      '<span class="state"></span>' +
      '<a class="il-btn small primary download" hidden>Download</a>' +
      "</div>";
    li.querySelector(".file-name").textContent = entry.file.name;
    li.querySelector(".thumb").style.backgroundImage = entry.thumbUrl ? 'url("' + entry.thumbUrl + '")' : "";
    entry.node = li;
    entry.ui = {
      meta: li.querySelector(".file-meta"),
      state: li.querySelector(".state"),
      download: li.querySelector(".download"),
    };
    entry.ui.download.addEventListener("click", function (ev) {
      if (!entry.out || !entry.outUrl) ev.preventDefault();
      else ev.stopPropagation();
    });
    li.addEventListener("click", function (ev) {
      if (ev.target.closest("a")) return;
      selectEntry(entry);
    });
    return li;
  }

  function heicLike(file) {
    const name = (file && file.name ? file.name : "").toLowerCase();
    const type = (file && file.type ? file.type : "").toLowerCase();
    return /\.(heic|heif)$/.test(name) || type === "image/heic" || type === "image/heif";
  }

  function metaText(entry) {
    if (entry.status === "error") {
      if (entry.error === "too-large") return "too large to process — max 12,000 px a side / 80 MP";
      if (heicLike(entry.file)) {
        return "iPhone HEIC — the decoder could not run in this browser; see the note under the list";
      }
      return "this file could not be read as an image (JPEG, PNG, WebP, GIF, AVIF and BMP work)";
    }
    if (!entry.out) {
      return entry.srcW ? entry.srcW + " × " + entry.srcH + " px · " + core.formatBytes(entry.file.size) : core.formatBytes(entry.file.size);
    }
    return (
      entry.srcW + " × " + entry.srcH +
      " → " + entry.out.width + " × " + entry.out.height + " px · " +
      core.formatBytes(entry.file.size) + " → " + core.formatBytes(entry.out.bytes) +
      (entry.out.quality ? " · quality " + entry.out.quality : "") +
      (entry.out.heicConverted ? " · HEIC converted here" : "")
    );
  }

  function updateRow(entry) {
    if (!entry.ui) return;
    entry.ui.meta.textContent = metaText(entry);
    if (entry.status === "ready" && entry.out) {
      const saved = core.percentSaved(entry.file.size, entry.out.bytes);
      if (saved !== null) {
        const span = document.createElement("span");
        span.className = saved >= 0 ? "save" : "warn";
        span.textContent = saved >= 0 ? "−" + saved + "%" : "+" + Math.abs(saved) + "%";
        span.title = "size change from the original file";
        entry.ui.meta.appendChild(document.createTextNode(" "));
        entry.ui.meta.appendChild(span);
      }
      if (entry.out.met === true || entry.out.met === false) {
        const cap = targetBytesFor(activePreset());
        const badge = document.createElement("span");
        badge.className = entry.out.met ? "save target-badge" : "warn target-badge";
        badge.textContent = entry.out.met ? "≤ " + core.formatBytes(cap) + " ✓" : "over " + core.formatBytes(cap);
        badge.title = entry.out.met
          ? "the real output file is under the target size"
          : "the target could not be reached at any quality or size tried — this is the smallest result";
        entry.ui.meta.appendChild(document.createTextNode(" "));
        entry.ui.meta.appendChild(badge);
      }
      if (entry.out.background && entry.out.background.removed) {
        const bg = document.createElement("span");
        bg.className = "meta-tag";
        bg.textContent = "background removed";
        entry.ui.meta.appendChild(document.createTextNode(" "));
        entry.ui.meta.appendChild(bg);
      }
    }
    const st = entry.ui.state;
    st.className = "state";
    if (entry.status === "queued") st.textContent = "queued";
    else if (entry.status === "working") {
      st.innerHTML = '<span class="spinner" aria-hidden="true"></span>working';
    } else if (entry.status === "ready") {
      st.className = "state ready";
      st.textContent = Math.round(entry.out.ms || 0) + " ms";
      entry.ui.download.hidden = false;
      entry.ui.download.textContent = "Download";
      entry.ui.download.href = entry.outUrl;
      entry.ui.download.setAttribute("download", entry.out.name);
    } else if (entry.status === "error") {
      st.className = "state error";
      st.textContent = "error";
      entry.ui.download.hidden = true;
    } else {
      st.textContent = "—";
      entry.ui.download.hidden = true;
    }
  }

  function updateSummary() {
    const ready = state.files.filter(function (f) {
      return f.status === "ready";
    });
    const any = state.files.length > 0;
    el.summary.hidden = !any;
    el.emptyState.hidden = any;
    el.sumCount.textContent = String(state.files.length);
    let inBytes = 0;
    let outBytes = 0;
    ready.forEach(function (f) {
      inBytes += f.file.size;
      outBytes += f.out.bytes;
    });
    el.sumIn.textContent = core.formatBytes(inBytes);
    el.sumOut.textContent = core.formatBytes(outBytes);
    const saved = core.percentSaved(inBytes, outBytes);
    if (saved === null) {
      el.sumSave.textContent = "—";
      el.sumSave.className = "";
      el.sumSaveWrap.hidden = true;
    } else {
      el.sumSaveWrap.hidden = false;
      el.sumSave.textContent = (saved >= 0 ? "−" + saved : "+" + Math.abs(saved)) + "%";
      el.sumSave.className = saved >= 0 ? "good" : "bad";
    }
    const heicFailed = state.files.some(function (f) {
      return f.status === "error" && heicLike(f.file);
    });
    if (el.heicHint) el.heicHint.hidden = !heicFailed;
    const working = state.files.some(function (f) {
      return f.status === "working" || f.status === "queued";
    });
    el.sumState.textContent = working
      ? "converting… " + ready.length + "/" + state.files.length
      : ready.length === state.files.length && ready.length
        ? "done — " + ready.length + " ready"
        : "";
    el.zipBtn.disabled = !ready.length || working;
    el.zipLock.hidden = state.pro;
    el.convertBtn.disabled = !any;
    el.clearBtn.disabled = !any;
  }

  /* ---------------- before / after ---------------- */

  const cmp = {
    entry: null,
    split: 50,
    zoom: 1,
    panX: 0,
    panY: 0,
    drag: null,
    startX: 0,
    startY: 0,
    startSplit: 50,
    startPanX: 0,
    startPanY: 0,
  };

  function applyCompare() {
    const stage = el.compareStage;
    stage.style.setProperty("--split", cmp.split);
    stage.style.setProperty("--zoom", cmp.zoom);
    stage.style.setProperty("--px", cmp.panX + "px");
    stage.style.setProperty("--py", cmp.panY + "px");
    el.cmpHandle.setAttribute("aria-valuenow", String(Math.round(cmp.split)));
    el.cmpHandle.setAttribute("aria-valuetext", "split at " + Math.round(cmp.split) + "%");
    document.querySelectorAll(".zoom [data-zoom]").forEach(function (b) {
      b.setAttribute("aria-pressed", Number(b.dataset.zoom) === cmp.zoom ? "true" : "false");
    });
    stage.classList.toggle("is-zoomed", cmp.zoom > 1);
  }

  async function beforeSrcFor(entry) {
    if (entry.out && entry.out.heicConverted) {
      try {
        const jpeg = await core.heicToJpeg(entry.file);
        if (!entry.beforeUrl) entry.beforeUrl = URL.createObjectURL(jpeg);
        return entry.beforeUrl;
      } catch (err) {
        return entry.thumbUrl;
      }
    }
    return entry.thumbUrl;
  }

  async function openCompare(entry) {
    if (!entry || entry.removed || !entry.out || !entry.outUrl) return;
    cmp.entry = entry;
    el.compare.hidden = false;
    const src = await beforeSrcFor(entry);
    if (cmp.entry !== entry) return;
    el.cmpBeforeImg.src = src || "";
    el.cmpAfterImg.src = entry.outUrl;
    el.compareName.textContent = entry.file.name;

    const saved = core.percentSaved(entry.file.size, entry.out.bytes);
    const cap = targetBytesFor(activePreset());
    const bits = [
      "<span><b>Original</b> " + core.formatBytes(entry.file.size) + " · " + entry.srcW + "×" + entry.srcH + "</span>",
      "<span><b>Result</b> " + core.formatBytes(entry.out.bytes) + " · " + entry.out.width + "×" + entry.out.height + "</span>",
      saved === null ? "" : "<span class=\"cmp-save\">" + (saved >= 0 ? "−" + saved + "%" : "+" + Math.abs(saved) + "%") + " by size</span>",
      entry.out.quality ? "<span>quality " + entry.out.quality + "</span>" : "",
      entry.out.scale && entry.out.scale < 0.999 ? "<span>scaled to " + Math.round(entry.out.scale * 100) + "%</span>" : "",
      cap && entry.out.met === true ? "<span class=\"good\">target met: ≤ " + core.formatBytes(cap) + "</span>" : "",
      cap && entry.out.met === false ? "<span class=\"warn\">target not reachable: smallest was " + core.formatBytes(entry.out.bytes) + "</span>" : "",
      entry.out.mimeSwitched ? "<span>PNG output (JPEG has no transparency)</span>" : "",
    ];
    el.compareStats.innerHTML = bits.filter(Boolean).join("");
    applyCompare();
  }

  function selectEntry(entry) {
    if (!entry || entry.removed) return;
    state.selected = entry;
    document.querySelectorAll(".file-row").forEach(function (row) {
      row.classList.toggle("is-selected", row.dataset.id === entry.id);
    });
    if (entry.status === "ready" && entry.out) {
      openCompare(entry);
    } else {
      el.compare.hidden = false;
      el.compareName.textContent = entry.file.name + " — converting…";
      el.compareStats.innerHTML = "";
    }
  }

  function splitFromEvent(ev) {
    const rect = el.compareStage.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    return core.clamp((x / rect.width) * 100, 0, 100);
  }

  function wireCompare() {
    const stage = el.compareStage;
    if (!stage) return;
    stage.addEventListener("pointerdown", function (ev) {
      if (!cmp.entry) return;
      const handleBox = el.cmpHandle.getBoundingClientRect();
      const nearHandle = Math.abs(ev.clientX - (handleBox.left + handleBox.width / 2)) < 34;
      cmp.drag = nearHandle || cmp.zoom <= 1 ? "split" : "pan";
      cmp.startX = ev.clientX;
      cmp.startY = ev.clientY;
      cmp.startSplit = cmp.split;
      cmp.startPanX = cmp.panX;
      cmp.startPanY = cmp.panY;
      if (cmp.drag === "split") cmp.split = splitFromEvent(ev);
      applyCompare();
      stage.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    stage.addEventListener("pointermove", function (ev) {
      if (!cmp.drag) return;
      if (cmp.drag === "split") {
        cmp.split = splitFromEvent(ev);
      } else {
        cmp.panX = cmp.startPanX + (ev.clientX - cmp.startX);
        cmp.panY = cmp.startPanY + (ev.clientY - cmp.startY);
      }
      applyCompare();
    });
    ["pointerup", "pointercancel"].forEach(function (type) {
      stage.addEventListener(type, function () {
        cmp.drag = null;
      });
    });
    el.cmpHandle.addEventListener("keydown", function (ev) {
      const step = ev.shiftKey ? 10 : 2;
      if (ev.key === "ArrowLeft") cmp.split = core.clamp(cmp.split - step, 0, 100);
      else if (ev.key === "ArrowRight") cmp.split = core.clamp(cmp.split + step, 0, 100);
      else if (ev.key === "Home") cmp.split = 0;
      else if (ev.key === "End") cmp.split = 100;
      else return;
      ev.preventDefault();
      applyCompare();
    });
    document.querySelectorAll(".zoom [data-zoom]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        cmp.zoom = Number(btn.dataset.zoom) || 1;
        if (cmp.zoom === 1) {
          cmp.panX = 0;
          cmp.panY = 0;
        }
        applyCompare();
      });
    });
  }

  /* ---------------- queue ---------------- */

  function enqueue(entry) {
    entry.status = "queued";
    document.documentElement.dataset.settled = "0";
    updateRow(entry);
    state.queue.push(entry);
    pump();
  }

  async function pump() {
    if (state.working) return;
    state.working = true;
    while (state.queue.length) {
      const entry = state.queue.shift();
      if (entry.removed) continue;
      if (entry.version !== state.version) continue; // superseded by a settings change
      await convertOne(entry);
    }
    state.working = false;
    updateSummary();
    markSettled();
  }

  /** Tests and the UI both need one flag that says "nothing is pending". */
  function markSettled() {
    const pending = state.queue.length || state.working || document.querySelectorAll(".state.working, .state.queued").length;
    document.documentElement.dataset.settled = pending ? "0" : "1";
  }

  async function convertOne(entry) {
    entry.status = "working";
    updateRow(entry);
    updateSummary();
    try {
      const settings = currentSettings();
      const out = await core.processFile(entry.file, settings);
      if (entry.outUrl) URL.revokeObjectURL(entry.outUrl);
      entry.out = out;
      entry.outUrl = URL.createObjectURL(out.blob);
      entry.status = "ready";
      entry.error = null;
      updateRow(entry);
      updateSummary();
      if (state.selected === entry) openCompare(entry);
      return;
    } catch (err) {
      entry.status = "error";
      entry.error = err && err.message === "too-large" ? "too-large" : "decode-failed";
      entry.out = null;
      if (entry.outUrl) {
        URL.revokeObjectURL(entry.outUrl);
        entry.outUrl = null;
      }
    }
    updateRow(entry);
    updateSummary();
  }

  function restartBatch(delay) {
    state.version += 1;
    document.documentElement.dataset.settled = "0";
    const version = state.version;
    clearTimeout(state.reconvertTimer);
    state.reconvertTimer = setTimeout(function () {
      state.queue = state.files.map(function (entry) {
        entry.version = version;
        entry.status = "queued";
        updateRow(entry);
        return entry;
      });
      updateSummary();
      pump();
    }, delay || 0);
  }
  function addFiles(fileList) {
    const files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      /* HEIC/HEIF is let in on its name too: Chrome files it with no type,
         and a file that vanishes without a word is worse than one that says why. */
      return f && /^image\//.test(f.type || "") || /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i.test(f.name || "");
    });
    if (!files.length) return;
    const version = state.version;
    files.forEach(function (file) {
      const entry = {
        id: "f" + Math.random().toString(36).slice(2, 9),
        file: file,
        thumbUrl: URL.createObjectURL(file),
        status: "queued",
        version: version,
        srcW: 0,
        srcH: 0,
      };
      state.files.push(entry);
      el.fileList.appendChild(fileRow(entry));
      updateRow(entry);
      updateSummary();
      // probe first so the row shows "4000 × 3000 →" before the convert lands
      core
        .probe(file)
        .then(function (size) {
          entry.srcW = size.width;
          entry.srcH = size.height;
          updateRow(entry);
        })
        .catch(function () {});
      enqueue(entry);
    });
  }

  function clearAll() {
    state.files.forEach(function (entry) {
      entry.removed = true;
      if (entry.thumbUrl) URL.revokeObjectURL(entry.thumbUrl);
      if (entry.outUrl) URL.revokeObjectURL(entry.outUrl);
      if (entry.beforeUrl) URL.revokeObjectURL(entry.beforeUrl);
    });
    state.files = [];
    state.queue = [];
    state.selected = null;
    cmp.entry = null;
    el.compare.hidden = true;
    state.version += 1;
    el.fileList.innerHTML = "";
    updateSummary();
  }

  /* ---------------- downloads ---------------- */

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 4000);
  }

  async function downloadZip() {
    const ready = state.files.filter(function (f) {
      return f.status === "ready" && f.out;
    });
    if (!ready.length) return;
    if (!state.pro) {
      /* The moment someone wants the batch in one file is the moment to offer
         the licence, in place — not to move their focus to a box further down. */
      if (el.zipUpsell) el.zipUpsell.hidden = false;
      return;
    }
    const items = ready.map(function (f) {
      return { name: f.out.name, blob: f.out.blob };
    });
    el.zipBtn.disabled = true;
    el.zipBtn.textContent = "Zipping…";
    try {
      const zip = await core.makeZip(items);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(zip, "image-local-" + stamp + ".zip");
      el.zipBtn.textContent = "Download all (ZIP)";
    } catch (err) {
      licencePrompt("The ZIP could not be built in this browser (" + (err && err.message) + ").");
      el.zipBtn.textContent = "Download all (ZIP)";
    } finally {
      updateSummary();
    }
  }

  /* ---------------- licence ---------------- */

  function licencePrompt(text) {
    el.licenseMsg.textContent = text;
    el.licenseMsg.className = "license-msg err";
    el.licenseInput.focus();
  }

  function setPro(pro) {
    state.pro = pro;
    if (pro && el.zipUpsell) el.zipUpsell.hidden = true;
    el.proBadge.hidden = !pro;
    el.proActive.hidden = !pro;
    el.licenseRow.hidden = pro;
    el.licenseCopy.hidden = pro;
    el.presetTag.hidden = pro;
    el.watermarkTag.hidden = pro;
    el.presetField.classList.toggle("is-locked", !pro);
    el.watermarkField.classList.toggle("is-locked", !pro);
    el.preset.disabled = !pro;
    el.watermark.disabled = !pro;
    el.watermarkPos.disabled = !pro;
    el.presetName.disabled = !pro;
    el.savePresetBtn.disabled = !pro;
    el.deletePresetBtn.disabled = !pro;
    if (pro) syncControlsToPreset();
    updateSummary();
  }

  function licenceStateMessage(stateNow) {
    if (stateNow.plan === "pro") {
      const tail = stateNow.key ? " · key …" + String(stateNow.key).slice(-4) : "";
      el.licenseMsg.textContent = "Pro is active in this browser" + tail + ".";
      el.licenseMsg.className = "license-msg ok";
    } else if (stateNow.expired) {
      el.licenseMsg.textContent = "The stored key passed its yearly check — activate again to renew the offline window.";
      el.licenseMsg.className = "license-msg err";
    }
  }

  async function activate() {
    const key = el.licenseInput.value.trim();
    el.activateBtn.disabled = true;
    el.activateBtn.textContent = "Checking…";
    el.licenseMsg.textContent = "";
    el.licenseMsg.className = "license-msg";
    const res = await license.activate(key);
    el.activateBtn.disabled = false;
    el.activateBtn.textContent = "Activate";
    if (res.ok) {
      el.licenseInput.value = "";
      setPro(true);
      licenceStateMessage(res.state);
    } else {
      const map = {
        empty: "Paste the key from your receipt first.",
        "not-configured": "This build has no product connected yet.",
        network: "Gumroad could not be reached — check the connection and try again.",
        refunded: "That key belongs to a refunded or charged-back order.",
        ended: "That order is no longer active.",
        invalid: "Gumroad does not recognise that key for this product. Check for a missing line.",
      };
      el.licenseMsg.textContent = map[res.error] || "That key could not be verified.";
      el.licenseMsg.className = "license-msg err";
    }
  }

  /* ---------------- events ---------------- */

  function wire() {
    el.pickBtn.addEventListener("click", function () {
      el.fileInput.click();
    });
    el.fileInput.addEventListener("change", function () {
      addFiles(el.fileInput.files);
      el.fileInput.value = "";
    });

    ["dragenter", "dragover"].forEach(function (type) {
      el.dropzone.addEventListener(type, function (ev) {
        ev.preventDefault();
        el.dropzone.classList.add("is-over");
      });
    });
    ["dragleave", "drop"].forEach(function (type) {
      el.dropzone.addEventListener(type, function (ev) {
        ev.preventDefault();
        el.dropzone.classList.remove("is-over");
      });
    });
    el.dropzone.addEventListener("drop", function (ev) {
      if (ev.dataTransfer && ev.dataTransfer.files) addFiles(ev.dataTransfer.files);
    });
    // dropping anywhere else must not navigate away and lose processing
    window.addEventListener("dragover", function (ev) {
      ev.preventDefault();
    });
    window.addEventListener("drop", function (ev) {
      ev.preventDefault();
    });

    el.clearBtn.addEventListener("click", clearAll);
    el.convertBtn.addEventListener("click", function () {
      restartBatch(0);
    });
    el.zipBtn.addEventListener("click", downloadZip);
    if (el.zipUpsellClose) {
      el.zipUpsellClose.addEventListener("click", function () {
        el.zipUpsell.hidden = true;
      });
    }
    if (el.zipUpsellKey) {
      el.zipUpsellKey.addEventListener("click", function () {
        el.zipUpsell.hidden = true;
        document.getElementById("pro").scrollIntoView({ behavior: "smooth", block: "start" });
        setTimeout(function () { el.licenseInput.focus({ preventScroll: true }); }, 420);
      });
    }

    el.format.addEventListener("change", function () {
      restartBatch(120);
    });
    el.quality.addEventListener("input", function () {
      el.qualityOut.textContent = el.quality.value;
    });
    el.quality.addEventListener("change", function () {
      restartBatch(160);
    });
    el.resizeMode.addEventListener("change", function () {
      syncControlsToPreset();
      restartBatch(80);
    });
    el.resizeValue.addEventListener("change", function () {
      restartBatch(80);
    });
    el.noUpscale.addEventListener("change", function () {
      restartBatch(80);
    });

    el.targetSize.addEventListener("change", function () {
      syncTargetControls();
      restartBatch(60);
    });
    el.targetCustom.addEventListener("change", function () {
      restartBatch(60);
    });
    el.bgRemove.addEventListener("change", function () {
      el.bgTolWrap.hidden = !el.bgRemove.checked;
      restartBatch(0);
    });
    el.bgTolerance.addEventListener("input", function () {
      el.bgTolOut.textContent = el.bgTolerance.value;
    });
    el.bgTolerance.addEventListener("change", function () {
      restartBatch(0);
    });

    el.preset.addEventListener("change", function () {
      syncControlsToPreset();
      restartBatch(80);
    });

    el.watermark.addEventListener("input", function () {
      clearTimeout(state.watermarkTimer);
      state.watermarkTimer = setTimeout(function () {
        restartBatch(0);
      }, 350);
    });
    el.watermarkPos.addEventListener("change", function () {
      restartBatch(0);
    });

    el.savePresetBtn.addEventListener("click", function () {
      if (!state.pro) return;
      // A custom preset stores exactly what the manual controls say right now.
      const name = (el.presetName.value || "").trim() || "My preset";
      const mode = el.resizeMode.value;
      const value = Number(el.resizeValue.value);
      if (mode !== "none" && !(value > 0)) {
        el.presetHint.textContent = "Set a size first — choose width, height, longest side or percent, type the number, then Save current.";
        return;
      }
      const resize = mode === "none" ? { mode: "none" } : { mode: mode, value: value };
      const format = el.format.value;
      const quality = Number(el.quality.value);
      const formatLabel = core.FORMATS[format] ? core.FORMATS[format].label : format;
      const sizeLabel =
        mode === "none" ? "original size" : mode === "percent" ? value + "%" : value + " px " + mode.replace("longest", "longest side");
      const preset = {
        id: "custom-" + Date.now().toString(36),
        label: name + " — " + sizeLabel + ", " + formatLabel,
        resize: resize,
        format: format,
        quality: quality,
        note: "saved in this browser",
      };
      state.customPresets.push(preset);
      saveCustomPresets();
      fillPresetOptions(preset.id);
      el.presetName.value = "";
      syncControlsToPreset();
      restartBatch(0);
    });

    el.deletePresetBtn.addEventListener("click", function () {
      const preset = activePreset();
      if (!preset || !preset.custom) return;
      state.customPresets = state.customPresets.filter(function (p) {
        return p.id !== preset.id;
      });
      saveCustomPresets();
      fillPresetOptions("");
      syncControlsToPreset();
      restartBatch(0);
    });

    el.activateBtn.addEventListener("click", activate);
    el.licenseInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") activate();
    });
    el.deactivateBtn.addEventListener("click", function () {
      license.deactivate();
      setPro(false);
      el.licenseMsg.textContent = "Key removed from this browser.";
      el.licenseMsg.className = "license-msg";
      restartBatch(0);
    });
  }

  function boot() {
    state.pro = license.isPro();
    fillPresetOptions("");
    syncControlsToPreset();
    syncTargetControls();
    setPro(state.pro);
    licenceStateMessage(license.getState());
    el.licenseCopy.textContent = license.enabled()
      ? "Paste the key from your Gumroad receipt. It is checked once with Gumroad and kept in this browser only."
      : "This build has no Pro product connected, so every feature is free.";
    wire();
    wireCompare();
    updateSummary();
    document.documentElement.dataset.settled = "1";
    document.documentElement.dataset.imageLocalReady = "1";
  }

  window.IL.app = {
    state: state,
    currentSettings: currentSettings,
    addFiles: addFiles,
    restartBatch: restartBatch,
    selectEntry: selectEntry,
    openCompare: openCompare,
    compare: cmp,
  };
  boot();
})();
