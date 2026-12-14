/* 증명사진 규격 도구 — 모든 계산은 이 파일 안에서 끝난다.
 * 네트워크 요청 없음(fetch/XHR/외부 스크립트 0). 사용자가 고른 사진은 브라우저 메모리에만 있다.
 * 예시 사진은 페이지와 함께 받는 같은 사이트 이미지이며, 실제 인물이 아닌 AI 생성 이미지다. */
(() => {
  'use strict';

  const DPI = 300;

  /* headTop: 규격 프레임 안에서 머리 정수리가 있어야 할 높이(0~1)
   * headFrac: 정수리에서 턱까지가 프레임 높이에서 차지하는 비율 */
  const PRESETS = [
    { id: 'kr-passport', name: '여권', mm: [35, 45], px: [413, 531], note: '흰 배경 · 정면 · 무표정', headTop: 0.08, headFrac: 0.72 },
    { id: 'us-visa', name: '미국 비자', mm: [50.8, 50.8], px: [600, 600], note: '2×2인치 정사각 · 머리 50~69%', headTop: 0.17, headFrac: 0.60 },
    { id: 'cn-visa', name: '중국 비자', mm: [33, 48], px: [390, 567], note: '두상 비율 요건 별도', headTop: 0.09, headFrac: 0.70 },
    { id: 'ban', name: '반명함 · 이력서', mm: [30, 40], px: [354, 472], note: '회사·학교별로 확인', headTop: 0.09, headFrac: 0.70 },
    { id: 'driver', name: '운전면허', mm: [35, 45], px: [413, 531], note: '6개월 이내', headTop: 0.08, headFrac: 0.72 },
    { id: 'roster', name: '주민등록 · 학생증', mm: [30, 40], px: [354, 472], note: '색 배경 허용', headTop: 0.09, headFrac: 0.70 },
  ];

  /* 예시 사진 — AI로 만든 이미지. face 는 760×1013 기준 실측 위치(0~1). */
  const DEMOS = [
    { id: 'man', chip: '남성 · 흰 배경', src: 'img/example-passport-man.webp', face: { top: 0.135, chin: 0.565, eye: 0.375, cx: 0.5 } },
    { id: 'woman', chip: '여성 · 그레이', src: 'img/example-resume-woman.webp', face: { top: 0.115, chin: 0.530, eye: 0.345, cx: 0.5 } },
    { id: 'young', chip: '청년 · 셔츠', src: 'img/example-student-man.webp', face: { top: 0.105, chin: 0.590, eye: 0.375, cx: 0.5 } },
  ];

  const $ = (id) => document.getElementById(id);
  const el = {
    file: $('file'), drop: $('drop'), fileHint: $('fileHint'), toolNote: $('toolNote'), pickChip: $('pickChip'),
    presets: $('presets'), zoom: $('zoom'), zoomOut: $('zoomOut'),
    rotL: $('rotL'), rotR: $('rotR'), fit: $('fit'), guides: $('guides'),
    stage: $('stage'), canvas: $('preview'), stageNote: $('stageNote'), badge: $('specBadge'),
    saveJpg: $('saveJpg'), saveSheet: $('saveSheet'), saveHint: $('saveHint'),
    sheetPrev: $('sheetPrev'), sheetCap: $('sheetCap'),
    mCin: $('mCin'), mPx: $('mPx'), mRatio: $('mRatio'),
    heroBadge: $('heroBadge'), heroBefore: $('heroBefore'), heroAfter: $('heroAfter'), heroSheet: $('heroSheet'), heroSheetCap: $('heroSheetCap'),
    checkFile: $('checkFile'), checkOut: $('checkOut'), specRows: $('specRows'),
  };

  const state = { img: null, demo: null, preset: PRESETS[0], rot: 0, zoom: 1, panX: 0, panY: 0, auto: false };

  const fmtMm = (p) => {
    const f = (v) => (Number.isInteger(v) ? v : v.toFixed(1));
    return `${f(p.mm[0])}×${f(p.mm[1])}mm`;
  };
  const imgW = (img) => img.width || img.naturalWidth || 0;
  const imgH = (img) => img.height || img.naturalHeight || 0;

  /* state 를 잠깐 갈아끼워 같은 그리기 코드를 다른 사진·규격에 쓴다 */
  function withTempState(temp, fn) {
    const back = {};
    Object.keys(temp).forEach((k) => { back[k] = state[k]; });
    Object.assign(state, temp);
    try { return fn(); } finally { Object.assign(state, back); }
  }

  /* ---------- 기하 ---------- */
  function transform(W, H) {
    const img = state.img;
    if (!img) return null;
    const iw = imgW(img), ih = imgH(img);
    const quarter = state.rot % 180 !== 0;
    const rw = quarter ? ih : iw, rh = quarter ? iw : ih;
    const base = Math.max(W / rw, H / rh);
    const s = base * state.zoom;
    return { iw, ih, s, ox: W / 2 + state.panX * W, oy: H / 2 + state.panY * H };
  }

  /* 예시 사진을 규격 프레임에 앉히는 배율·이동값 (얼굴 위치를 미리 알고 계산한다) */
  function autoFrame(W, H, iw, ih, preset, face) {
    const base = Math.max(W / iw, H / ih);
    let zoom = (preset.headFrac * H) / ((face.chin - face.top) * ih) / base;
    zoom = Math.min(3, Math.max(1, zoom));
    const s = base * zoom;
    return {
      zoom,
      panY: preset.headTop - 0.5 - (face.top * ih - ih / 2) * s / H,
      panX: (0.5 - face.cx) * iw * s / W,
    };
  }

  function drawPhoto(ctx, W, H, opts = {}) {
    ctx.clearRect(0, 0, W, H);
    const t = transform(W, H);
    if (!t) return;
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.translate(t.ox, t.oy);
    ctx.rotate((state.rot * Math.PI) / 180);
    ctx.scale(t.s, t.s);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, -t.iw / 2, -t.ih / 2);
    ctx.restore();
    if (opts.guides) drawGuides(ctx, W, H, opts.labels);
  }

  function guideLines(preset) {
    return [
      [preset.headTop, '머리 위 여백'],
      [preset.headTop + preset.headFrac * 0.556, '눈높이'],
      [preset.headTop + preset.headFrac, '턱선'],
    ];
  }

  function drawGuides(ctx, W, H, labels) {
    const fs = Math.max(9, Math.round(W / 32));
    const dash = [Math.max(4, W / 48), Math.max(3, W / 90)];
    ctx.save();
    ctx.lineWidth = Math.max(1, W / 420);
    ctx.strokeStyle = 'rgba(32,199,184,.9)';
    ctx.setLineDash(dash);
    if (labels) ctx.font = `600 ${fs}px system-ui, -apple-system, "Apple SD Gothic Neo", sans-serif`;
    guideLines(state.preset).forEach(([f, label]) => {
      const y = Math.round(H * f) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      if (!labels) return;
      const tw = ctx.measureText(label).width;
      const above = y > fs + 9;
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(6,17,34,.74)';
      ctx.fillRect(5, above ? y - fs - 5 : y + 3, tw + 12, fs + 8);
      ctx.fillStyle = '#bff7f0';
      ctx.fillText(label, 11, above ? y - 7 : y + fs + 4);
      ctx.setLineDash(dash);
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,.5)';
    ctx.lineWidth = Math.max(1, W / 700);
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    ctx.restore();
  }

  /* ---------- 규격 ---------- */
  function renderPresets() {
    el.presets.innerHTML = '';
    PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'preset';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p.id === state.preset.id));
      b.dataset.id = p.id;
      b.innerHTML = `<b>${p.name}</b><span>${fmtMm(p)} · ${p.px[0]}×${p.px[1]}px</span>`;
      b.addEventListener('click', () => selectPreset(p.id));
      el.presets.appendChild(b);
    });
  }

  function selectPreset(id) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    state.preset = p;
    [...el.presets.children].forEach((c) => c.setAttribute('aria-checked', String(c.dataset.id === id)));
    const [w, h] = p.px;
    el.canvas.width = w; el.canvas.height = h;
    el.badge.textContent = `${p.name} ${fmtMm(p)} · ${w}×${h}px`;
    el.mCin.textContent = fmtMm(p);
    el.mPx.textContent = `${w}×${h}`;
    el.mRatio.textContent = (w / h).toFixed(3);
    el.heroBadge.textContent = `${p.name} ${fmtMm(p)}`;
    if (state.auto && state.demo) {
      applyAutoFrame();
    } else {
      state.panX = 0; state.panY = 0; state.zoom = 1;
      syncZoom();
    }
    draw();
    drawHero();
  }

  function applyAutoFrame() {
    const d = DEMOS.find((x) => x.id === state.demo);
    if (!d || !state.img) return;
    const [W, H] = state.preset.px;
    const f = autoFrame(W, H, imgW(state.img), imgH(state.img), state.preset, d.face);
    state.zoom = f.zoom; state.panX = f.panX; state.panY = f.panY;
    syncZoom();
  }

  function syncZoom() {
    const pct = Math.round(state.zoom * 100);
    el.zoom.value = String(Math.min(300, Math.max(100, pct)));
    el.zoomOut.textContent = `${pct}%`;
  }

  /* ---------- 예시 / 내 사진 ---------- */
  function startDemo(id) {
    const d = DEMOS.find((x) => x.id === id) || DEMOS[0];
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      state.img = img; state.demo = d.id; state.auto = true; state.rot = 0;
      el.stage.classList.add('has-photo');
      el.saveJpg.disabled = false; el.saveSheet.disabled = false;
      el.fileHint.textContent = `예시 사진(${d.chip})입니다. AI로 만든 이미지이고 실제 인물이 아닙니다. 내 사진을 고르면 이 자리에서 바로 바뀝니다.`;
      el.toolNote.textContent = '예시 사진에 규격이 적용된 상태입니다. 끌어서 옮겨 보거나, 내 사진을 고르세요.';
      document.querySelectorAll('.chip[data-demo]').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.demo === d.id)));
      applyAutoFrame();
      draw();
      drawHero();
    };
    img.onerror = () => {
      el.fileHint.textContent = '예시 사진을 불러오지 못했습니다. 내 사진을 골라 주세요.';
    };
    img.src = d.src;
  }

  async function openFile(file) {
    if (!file) return;
    el.fileHint.textContent = '사진을 읽는 중…';
    try {
      let bmp;
      if ('createImageBitmap' in window) {
        try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
        catch { bmp = await createImageBitmap(file); }
      } else {
        bmp = await loadViaImg(file);
      }
      state.img = bmp;
      state.demo = null; state.auto = false;
      state.rot = 0; state.zoom = 1; state.panX = 0; state.panY = 0;
      syncZoom();
      el.stage.classList.add('has-photo');
      el.saveJpg.disabled = false; el.saveSheet.disabled = false;
      const w = imgW(bmp), h = imgH(bmp);
      const mmW = (w / DPI) * 25.4, mmH = (h / DPI) * 25.4;
      el.fileHint.textContent = `${w}×${h}px · 300dpi 기준 ${mmW.toFixed(0)}×${mmH.toFixed(0)}mm · ${(file.size / 1048576).toFixed(2)}MB`;
      el.toolNote.textContent = '내 사진으로 작업 중입니다. 사진은 브라우저 밖으로 나가지 않습니다.';
      document.querySelectorAll('.chip[data-demo]').forEach((c) => c.setAttribute('aria-pressed', 'false'));
      draw();
    } catch (e) {
      el.fileHint.textContent = '이 파일은 브라우저가 열지 못했습니다. JPG나 PNG로 저장한 뒤 다시 시도해 주세요.';
    }
  }

  function loadViaImg(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }

  /* ---------- 미리보기 ---------- */
  let sheetRaf = 0;
  function draw() {
    drawPhoto(el.canvas.getContext('2d'), el.canvas.width, el.canvas.height, { guides: el.guides.checked, labels: true });
    if (sheetRaf) return;
    sheetRaf = requestAnimationFrame(() => { sheetRaf = 0; drawSheetPreview(); });
  }

  function drawSheetPreview() {
    if (!state.img) return;
    const sheet = buildSheet(600, 900);
    const c = el.sheetPrev;
    c.width = sheet.width; c.height = sheet.height;
    c.getContext('2d').drawImage(sheet, 0, 0);
    const l = sheet.__layout;
    el.sheetCap.textContent = `4×6인치 한 장에 ${l.cols}×${l.rows} = ${l.cols * l.rows}장 · 재단선 포함`;
  }

  /* ---------- 조작 ---------- */
  el.zoom.addEventListener('input', (e) => {
    state.auto = false;
    state.zoom = Number(e.target.value) / 100;
    el.zoomOut.textContent = `${e.target.value}%`;
    draw();
  });
  el.rotL.addEventListener('click', () => { state.auto = false; state.rot = (state.rot + 270) % 360; draw(); });
  el.rotR.addEventListener('click', () => { state.auto = false; state.rot = (state.rot + 90) % 360; draw(); });
  el.fit.addEventListener('click', () => {
    state.rot = 0; state.panX = 0; state.panY = 0;
    if (state.auto && state.demo) applyAutoFrame();
    else { state.zoom = 1; syncZoom(); }
    draw();
  });
  el.guides.addEventListener('change', draw);

  let drag = null;
  el.canvas.addEventListener('pointerdown', (e) => {
    if (!state.img) return;
    el.canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY };
  });
  el.canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    state.auto = false;
    const rect = el.canvas.getBoundingClientRect();
    state.panX = drag.px + (e.clientX - drag.x) / rect.width;
    state.panY = drag.py + (e.clientY - drag.y) / rect.height;
    draw();
  });
  const endDrag = () => { drag = null; };
  el.canvas.addEventListener('pointerup', endDrag);
  el.canvas.addEventListener('pointercancel', endDrag);

  el.file.addEventListener('change', (e) => openFile(e.target.files && e.target.files[0]));
  el.pickChip.addEventListener('click', () => el.file.click());
  ['dragenter', 'dragover'].forEach((t) => el.drop.addEventListener(t, (e) => { e.preventDefault(); el.drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((t) => el.drop.addEventListener(t, (e) => { e.preventDefault(); el.drop.classList.remove('is-over'); }));
  el.drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) openFile(f);
  });

  document.querySelectorAll('.chip[data-demo]').forEach((chip) => {
    chip.addEventListener('click', () => startDemo(chip.dataset.demo));
  });

  document.querySelectorAll('.example-card').forEach((card) => {
    card.addEventListener('click', () => {
      startDemo(card.dataset.demo);
      selectPreset(card.dataset.preset);
      const tool = document.getElementById('tool');
      if (tool) tool.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  /* ---------- 저장 ---------- */
  function renderExportCanvas(W, H) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    drawPhoto(c.getContext('2d'), W, H, { guides: false });
    return c;
  }

  function toBlob(canvas, q = 0.94) {
    return new Promise((res) => canvas.toBlob(res, 'image/jpeg', q));
  }

  /* JPG 헤더(JFIF APP0)의 밀도 값을 dpi로 바꾼다. 이게 없으면 인화 주문에서 72dpi로 읽힌다. */
  async function withDpi(blob, dpi = DPI) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    for (let i = 0; i < buf.length - 20; i++) {
      if (buf[i] === 0xFF && buf[i + 1] === 0xE0 && buf[i + 4] === 0x4A && buf[i + 5] === 0x46 && buf[i + 6] === 0x49 && buf[i + 7] === 0x46 && buf[i + 8] === 0x00) {
        buf[i + 11] = 1;
        buf[i + 12] = (dpi >> 8) & 0xFF; buf[i + 13] = dpi & 0xFF;
        buf[i + 14] = (dpi >> 8) & 0xFF; buf[i + 15] = dpi & 0xFF;
        return new Blob([buf], { type: 'image/jpeg' });
      }
    }
    return blob;
  }

  function save(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function safeName(s) { return String(s).replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40); }

  el.saveJpg.addEventListener('click', async () => {
    if (!state.img) return;
    el.saveJpg.disabled = true;
    const [W, H] = state.preset.px;
    const blob = await withDpi(await toBlob(renderExportCanvas(W, H)));
    save(blob, `증명사진_${safeName(state.preset.name)}_${W}x${H}_${stamp()}.jpg`);
    el.saveHint.textContent = `${W}×${H}px · 300dpi JPG로 저장했습니다. 인화 주문 시 300dpi로 인식됩니다.`;
    el.saveJpg.disabled = false;
  });

  el.saveSheet.addEventListener('click', async () => {
    if (!state.img) return;
    el.saveSheet.disabled = true;
    const sheet = buildSheet(1200, 1800);
    const blob = await withDpi(await toBlob(sheet));
    save(blob, `인화시트_${safeName(state.preset.name)}_4x6_${stamp()}.jpg`);
    const info = sheet.__layout;
    el.saveHint.textContent = `4×6인치(1200×1800px) 한 장에 ${info.cols}×${info.rows} = ${info.cols * info.rows}장을 배치했습니다. 재단선을 따라 자르세요.`;
    el.saveSheet.disabled = false;
  });

  /* ---------- 인화 시트 ---------- */
  /* 4×6인치 한 장에 최대한 많이, 그러나 간격·여백이 있는 쪽을 먼저 고른다.
   * 사진 픽셀은 규격 그대로라 줄일 수 없으므로, 들어가는 장수가 가장 많은 배치 중
   * 여백과 간격이 가장 넉넉한 것을 쓴다. (미국 비자 600×600은 여백 없이 2×3=6장) */
  function layoutSheet(SW, SH, pw, ph) {
    const steps = [0.06, 0.05, 0.045, 0.04, 0.035, 0.03, 0.025, 0.02, 0.015, 0.01, 0.005, 0];
    let best = null;
    steps.forEach((m) => {
      steps.forEach((g) => {
        const margin = Math.round(SW * m), gap = Math.round(SW * g);
        const cols = Math.max(1, Math.floor((SW - 2 * margin + gap) / (pw + gap)));
        const rows = Math.max(1, Math.floor((SH - 2 * margin + gap) / (ph + gap)));
        const gridW = cols * pw + (cols - 1) * gap;
        const gridH = rows * ph + (rows - 1) * gap;
        if (gridW > SW || gridH > SH) return;
        const cand = { gap, margin, cols, rows, gridW, gridH, count: cols * rows, room: margin + gap };
        if (!best || cand.count > best.count || (cand.count === best.count && cand.room > best.room)) best = cand;
      });
    });
    best.x0 = Math.round((SW - best.gridW) / 2);
    best.y0 = Math.round((SH - best.gridH) / 2);
    return best;
  }

  function sheetFromPhoto(photo, SW, SH) {
    const pw = photo.width, ph = photo.height;
    const L = layoutSheet(SW, SH, pw, ph);
    const c = document.createElement('canvas');
    c.width = SW; c.height = SH;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SW, SH);
    for (let r = 0; r < L.rows; r++) {
      for (let k = 0; k < L.cols; k++) {
        ctx.drawImage(photo, L.x0 + k * (pw + L.gap), L.y0 + r * (ph + L.gap), pw, ph);
      }
    }
    ctx.strokeStyle = 'rgba(0,0,0,.3)';
    ctx.lineWidth = Math.max(1, Math.round(SW / 600));
    ctx.setLineDash([Math.round(SW / 130), Math.round(SW / 170)]);
    for (let k = 0; k <= L.cols; k++) {
      const x = Math.round(L.x0 - L.gap / 2 + k * (pw + L.gap)) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, L.y0 - L.gap / 2); ctx.lineTo(x, L.y0 + L.gridH + L.gap / 2); ctx.stroke();
    }
    for (let r = 0; r <= L.rows; r++) {
      const y = Math.round(L.y0 - L.gap / 2 + r * (ph + L.gap)) + 0.5;
      ctx.beginPath(); ctx.moveTo(L.x0 - L.gap / 2, y); ctx.lineTo(L.x0 + L.gridW + L.gap / 2, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    c.__layout = L;
    return c;
  }

  function buildSheet(SW, SH) {
    const k = SW / 1200;
    const [PW, PH] = state.preset.px;
    const photo = renderExportCanvas(Math.round(PW * k), Math.round(PH * k));
    return sheetFromPhoto(photo, SW, SH);
  }

  /* ---------- 히어로: 원본 → 자른 결과 → 인화 시트 ---------- */
  function drawHero() {
    const d = DEMOS.find((x) => x.id === (state.demo || 'man')) || DEMOS[0];
    const preset = PRESETS.find((p) => p.id === state.preset.id) || PRESETS[0];
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const iw = img.naturalWidth, ih = img.naturalHeight;
      const [PW, PH] = preset.px;
      const f = autoFrame(PW, PH, iw, ih, preset, d.face);
      const s = Math.max(PW / iw, PH / ih) * f.zoom;

      /* 1) 원본 위에 규격 프레임 */
      const cb = el.heroBefore, W = cb.width, H = cb.height;
      const bx = cb.getContext('2d');
      const cover = Math.max(W / iw, H / ih);
      const dw = iw * cover, dh = ih * cover;
      bx.clearRect(0, 0, W, H);
      bx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      const x0 = (iw / 2 - (PW / 2 + f.panX * PW) / s) * cover;
      const x1 = (iw / 2 + (PW / 2 - f.panX * PW) / s) * cover;
      const y0 = (ih / 2 - (PH / 2 + f.panY * PH) / s) * cover;
      const y1 = (ih / 2 + (PH / 2 - f.panY * PH) / s) * cover;
      const rw = Math.min(W, Math.max(10, x1 - x0)), rh = Math.min(H, Math.max(10, y1 - y0));
      bx.save();
      bx.fillStyle = 'rgba(6,17,34,.54)';
      bx.beginPath(); bx.rect(0, 0, W, H); bx.rect(x0, y0, rw, rh); bx.fill('evenodd');
      bx.strokeStyle = 'rgba(127,233,222,.95)';
      bx.lineWidth = 4;
      bx.setLineDash([14, 10]);
      bx.strokeRect(x0, y0, rw, rh);
      bx.restore();

      withTempState({ img, demo: null, zoom: f.zoom, panX: f.panX, panY: f.panY, rot: 0, preset }, () => {
        /* 2) 자른 결과 */
        const ca = el.heroAfter;
        drawPhoto(ca.getContext('2d'), ca.width, ca.height, { guides: true, labels: false });

        /* 3) 4×6 인화 시트 */
        const cs = el.heroSheet;
        const k = cs.width / 1200;
        const photo = renderExportCanvas(Math.round(PW * k), Math.round(PH * k));
        const sheet = sheetFromPhoto(photo, cs.width, cs.height);
        const sc = cs.getContext('2d');
        sc.clearRect(0, 0, cs.width, cs.height);
        sc.drawImage(sheet, 0, 0);
        if (el.heroSheetCap) {
          const L = sheet.__layout;
          el.heroSheetCap.textContent = `한 장에 ${L.cols}×${L.rows} = ${L.cols * L.rows}장 · 재단선 포함`;
        }
      });
    };
    img.src = d.src;
  }

  /* ---------- 규격별 예시 카드 ---------- */
  function drawExamples() {
    document.querySelectorAll('.example-card').forEach((card) => {
      const canvas = card.querySelector('canvas');
      if (!canvas) return;
      const d = DEMOS.find((x) => x.id === card.dataset.demo) || DEMOS[0];
      const preset = PRESETS.find((p) => p.id === card.dataset.preset) || PRESETS[0];
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        const iw = img.naturalWidth, ih = img.naturalHeight;
        const W = canvas.width, H = canvas.height;
        const f = autoFrame(W, H, iw, ih, preset, d.face);
        withTempState({ img, demo: null, zoom: f.zoom, panX: f.panX, panY: f.panY, rot: 0, preset }, () => {
          drawPhoto(canvas.getContext('2d'), W, H, { guides: false });
        });
      };
      img.src = d.src;
    });
  }

  /* ---------- 검사기 ---------- */
  el.checkFile.addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => loadViaImg(f));
      const w = imgW(bmp), h = imgH(bmp);
      const mmW = (w / DPI) * 25.4, mmH = (h / DPI) * 25.4;
      const ratio = w / h;
      const hits = PRESETS.filter((p) => {
        const pr = p.px[0] / p.px[1];
        const exact = Math.abs(p.px[0] - w) <= 3 && Math.abs(p.px[1] - h) <= 3;
        const ratioOk = Math.abs(pr - ratio) / pr < 0.02;
        const mmOk = Math.abs(p.mm[0] - mmW) < 1.2 && Math.abs(p.mm[1] - mmH) < 1.2;
        return exact || (ratioOk && mmOk);
      });
      const rows = hits.length
        ? hits.map((p) => `<li><b>${p.name}</b> (${fmtMm(p)}, ${p.px[0]}×${p.px[1]}px) — 규격과 맞습니다</li>`).join('')
        : '<li>일치하는 규격이 없습니다. 비율이나 크기를 맞춰 다시 자르는 편이 좋습니다.</li>';
      el.checkOut.hidden = false;
      el.checkOut.innerHTML = `
        <p><b>${f.name}</b></p>
        <p>픽셀 ${w}×${h} · 비율 ${ratio.toFixed(3)} (가로/세로) · 파일 ${(f.size / 1024).toFixed(0)}KB</p>
        <p>300dpi로 인쇄하면 <b>${mmW.toFixed(1)}×${mmH.toFixed(1)}mm</b> (72dpi로 인쇄하면 ${(mmW * DPI / 72).toFixed(0)}×${(mmH * DPI / 72).toFixed(0)}mm)</p>
        <p class="${hits.length ? 'ok' : 'no'}">${hits.length ? '규격에 맞습니다' : '규격과 다릅니다'}</p>
        <ul>${rows}</ul>
        <p class="fineprint">비율과 크기만 본 결과입니다. 배경·표정·조명 같은 요건은 접수처 기준으로 확인하세요.</p>`;
    } catch {
      el.checkOut.hidden = false;
      el.checkOut.innerHTML = '<p class="no">이 파일은 브라우저가 열지 못했습니다. JPG나 PNG로 저장해 다시 시도해 주세요.</p>';
    }
  });

  /* ---------- 규격표 ---------- */
  function renderSpecTable() {
    el.specRows.innerHTML = PRESETS.map((p) => {
      const r = (p.px[0] / p.px[1]).toFixed(3);
      return `<tr><td><b>${p.name}</b></td><td>${fmtMm(p)}</td><td>${p.px[0]}×${p.px[1]}</td><td>${r}</td><td>${p.note}</td></tr>`;
    }).join('');
  }

  renderPresets();
  renderSpecTable();
  selectPreset(state.preset.id);
  startDemo('man');
  drawExamples();
})();
