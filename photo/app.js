/* 증명사진 규격 도구 — 모든 계산은 이 파일 안에서 끝난다.
 * 네트워크 요청 없음(fetch/XHR/외부 스크립트 0). 사진은 브라우저 메모리에만 있다. */
(() => {
  'use strict';

  const DPI = 300;
  const PRESETS = [
    { id: 'kr-passport', name: '여권', mm: [35, 45], px: [413, 531], note: '흰 배경 · 정면 · 무표정' },
    { id: 'us-visa', name: '미국 비자', mm: [50.8, 50.8], px: [600, 600], note: '2×2인치 정사각' },
    { id: 'cn-visa', name: '중국 비자', mm: [33, 48], px: [390, 567], note: '두상 비율 요건 별도' },
    { id: 'ban', name: '반명함 · 이력서', mm: [30, 40], px: [354, 472], note: '회사·학교별로 확인' },
    { id: 'driver', name: '운전면허', mm: [35, 45], px: [413, 531], note: '6개월 이내' },
    { id: 'roster', name: '주민등록 · 학생증', mm: [30, 40], px: [354, 472], note: '색 배경 허용' },
  ];

  const $ = (id) => document.getElementById(id);
  const el = {
    file: $('file'), drop: $('drop'), fileHint: $('fileHint'),
    presets: $('presets'), zoom: $('zoom'), zoomOut: $('zoomOut'),
    rotL: $('rotL'), rotR: $('rotR'), fit: $('fit'), guides: $('guides'),
    stage: $('stage'), canvas: $('preview'), stageEmpty: $('stageEmpty'), stageNote: $('stageNote'),
    badge: $('specBadge'), saveJpg: $('saveJpg'), saveSheet: $('saveSheet'), saveHint: $('saveHint'),
    checkFile: $('checkFile'), checkOut: $('checkOut'), specRows: $('specRows'),
  };

  const state = { bmp: null, rot: 0, zoom: 1, panX: 0, panY: 0, preset: PRESETS[0], name: '' };

  /* ---------- 규격 목록 ---------- */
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

  function fmtMm(p) {
    const f = (v) => (Number.isInteger(v) ? v : v.toFixed(1));
    return `${f(p.mm[0])}×${f(p.mm[1])}mm`;
  }

  function selectPreset(id) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    state.preset = p;
    [...el.presets.children].forEach((c) => c.setAttribute('aria-checked', String(c.dataset.id === id)));
    const [w, h] = p.px;
    el.canvas.width = w; el.canvas.height = h;
    el.badge.textContent = `${p.name} ${fmtMm(p)} · ${w}×${h}px`;
    state.panX = 0; state.panY = 0; state.zoom = 1; el.zoom.value = '100'; el.zoomOut.textContent = '100%';
    draw();
  }

  /* ---------- 사진 열기 ---------- */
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
      state.bmp = bmp;
      state.name = (file.name || 'photo').replace(/\.[^.]+$/, '');
      state.rot = 0; state.zoom = 1; state.panX = 0; state.panY = 0;
      el.zoom.value = '100'; el.zoomOut.textContent = '100%';
      el.stage.classList.add('has-photo');
      el.saveJpg.disabled = false; el.saveSheet.disabled = false;
      const mmW = (bmp.width / DPI) * 25.4, mmH = (bmp.height / DPI) * 25.4;
      el.fileHint.textContent = `${bmp.width}×${bmp.height}px · 300dpi 기준 ${mmW.toFixed(0)}×${mmH.toFixed(0)}mm · ${(file.size / 1048576).toFixed(2)}MB`;
      el.stageNote.textContent = '끌어서 옮기고, 확대로 맞추세요. 가이드 선은 참고용입니다.';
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

  /* ---------- 그리기 ---------- */
  function paint(ctx, W, H, withGuides) {
    ctx.clearRect(0, 0, W, H);
    if (!state.bmp) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    const iw = state.bmp.width, ih = state.bmp.height;
    const rad = (state.rot * Math.PI) / 180;
    const quarter = state.rot % 180 !== 0;
    const rw = quarter ? ih : iw, rh = quarter ? iw : ih;
    const base = Math.max(W / rw, H / rh);
    const s = base * state.zoom;
    ctx.save();
    ctx.translate(W / 2 + state.panX * W, H / 2 + state.panY * H);
    ctx.rotate(rad);
    ctx.scale(s, s);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.bmp, -iw / 2, -ih / 2);
    ctx.restore();
    if (withGuides) drawGuides(ctx, W, H);
  }

  function drawGuides(ctx, W, H) {
    const lines = [
      [0.08, '머리 위 여백'],
      [0.44, '눈높이'],
      [0.82, '턱선'],
    ];
    ctx.save();
    ctx.lineWidth = Math.max(1, W / 400);
    ctx.strokeStyle = 'rgba(32,199,184,.85)';
    ctx.setLineDash([W / 60, W / 90]);
    const fs = Math.max(9, W / 30);
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    lines.forEach(([f, label], i) => {
      const y = Math.round(H * f) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      const tw = ctx.measureText(label).width;
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(6,17,34,.72)';
      ctx.fillRect(4, y - fs - 3, tw + 10, fs + 6);
      ctx.fillStyle = '#bff7f0';
      ctx.fillText(label, 9, y - 5);
      ctx.setLineDash([W / 60, W / 90]);
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = Math.max(1, W / 600);
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    ctx.restore();
  }

  function draw() {
    const W = el.canvas.width, H = el.canvas.height;
    const ctx = el.canvas.getContext('2d');
    paint(ctx, W, H, el.guides.checked);
  }

  /* ---------- 조작 ---------- */
  function setZoom(v) {
    state.zoom = v / 100;
    el.zoomOut.textContent = `${v}%`;
    draw();
  }

  el.zoom.addEventListener('input', (e) => setZoom(Number(e.target.value)));
  el.rotL.addEventListener('click', () => { state.rot = (state.rot + 270) % 360; draw(); });
  el.rotR.addEventListener('click', () => { state.rot = (state.rot + 90) % 360; draw(); });
  el.fit.addEventListener('click', () => { state.panX = 0; state.panY = 0; state.rot = 0; el.zoom.value = '100'; setZoom(100); });
  el.guides.addEventListener('change', draw);

  let drag = null;
  el.canvas.addEventListener('pointerdown', (e) => {
    if (!state.bmp) return;
    el.canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY };
  });
  el.canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const rect = el.canvas.getBoundingClientRect();
    state.panX = drag.px + (e.clientX - drag.x) / rect.width;
    state.panY = drag.py + (e.clientY - drag.y) / rect.height;
    draw();
  });
  const endDrag = () => { drag = null; };
  el.canvas.addEventListener('pointerup', endDrag);
  el.canvas.addEventListener('pointercancel', endDrag);

  /* ---------- 파일 선택 / 드래그 ---------- */
  el.file.addEventListener('change', (e) => openFile(e.target.files && e.target.files[0]));
  ['dragenter', 'dragover'].forEach((t) => el.drop.addEventListener(t, (e) => { e.preventDefault(); el.drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((t) => el.drop.addEventListener(t, (e) => { e.preventDefault(); el.drop.classList.remove('is-over'); }));
  el.drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) openFile(f);
  });

  /* ---------- 저장 ---------- */
  function renderExportCanvas(W, H) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    paint(c.getContext('2d'), W, H, false);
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
    if (!state.bmp) return;
    el.saveJpg.disabled = true;
    const [W, H] = state.preset.px;
    const blob = await withDpi(await toBlob(renderExportCanvas(W, H)));
    save(blob, `증명사진_${safeName(state.preset.name)}_${W}x${H}_${stamp()}.jpg`);
    el.saveHint.textContent = `${W}×${H}px · 300dpi JPG로 저장했습니다. 인화 주문 시 300dpi로 인식됩니다.`;
    el.saveJpg.disabled = false;
  });

  el.saveSheet.addEventListener('click', async () => {
    if (!state.bmp) return;
    el.saveSheet.disabled = true;
    const sheet = buildSheet();
    const blob = await withDpi(await toBlob(sheet));
    save(blob, `인화시트_${safeName(state.preset.name)}_4x6_${stamp()}.jpg`);
    const info = sheet.__layout;
    el.saveHint.textContent = `4×6인치(1200×1800px) 한 장에 ${info.cols}×${info.rows} = ${info.cols * info.rows}장을 배치했습니다. 재단선을 따라 자르세요.`;
    el.saveSheet.disabled = false;
  });

  function buildSheet() {
    const SW = 1200, SH = 1800;       // 4×6in @300dpi
    const gap = 36, margin = 36;      // 3mm 간격·여백
    const [pw, ph] = state.preset.px;
    const cols = Math.max(1, Math.floor((SW - 2 * margin + gap) / (pw + gap)));
    const rows = Math.max(1, Math.floor((SH - 2 * margin + gap) / (ph + gap)));
    const c = document.createElement('canvas');
    c.width = SW; c.height = SH;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SW, SH);
    const photo = renderExportCanvas(pw, ph);
    const gridW = cols * pw + (cols - 1) * gap;
    const gridH = rows * ph + (rows - 1) * gap;
    const x0 = Math.round((SW - gridW) / 2);
    const y0 = Math.round((SH - gridH) / 2);
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < cols; k++) {
        ctx.drawImage(photo, x0 + k * (pw + gap), y0 + r * (ph + gap), pw, ph);
      }
    }
    ctx.strokeStyle = 'rgba(0,0,0,.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    for (let k = 0; k <= cols; k++) {
      const x = Math.round(x0 - gap / 2 + k * (pw + gap)) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, y0 - gap / 2); ctx.lineTo(x, y0 + gridH + gap / 2); ctx.stroke();
    }
    for (let r = 0; r <= rows; r++) {
      const y = Math.round(y0 - gap / 2 + r * (ph + gap)) + 0.5;
      ctx.beginPath(); ctx.moveTo(x0 - gap / 2, y); ctx.lineTo(x0 + gridW + gap / 2, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    c.__layout = { cols, rows };
    return c;
  }

  /* ---------- 검사기 ---------- */
  el.checkFile.addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => loadViaImg(f));
      const w = bmp.width, h = bmp.height;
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
      const mm = fmtMm(p);
      const r = (p.px[0] / p.px[1]).toFixed(3);
      return `<tr><td><b>${p.name}</b></td><td>${mm}</td><td>${p.px[0]}×${p.px[1]}</td><td>${r}</td><td>${p.note}</td></tr>`;
    }).join('');
  }

  renderPresets();
  renderSpecTable();
  selectPreset(state.preset.id);
})();
