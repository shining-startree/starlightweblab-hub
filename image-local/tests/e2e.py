#!/usr/bin/env python3
"""Image Local — headless end-to-end test.

Runs the real page in headless Chromium against the real fixture files and
checks what comes back out:

  * every output has no EXIF / GPS / PNG text metadata
  * resize modes hit the requested size and never upscale
  * transparency survives a PNG round trip
  * the page makes zero network requests while converting
  * Pro (licence state) unlocks presets, the watermark and the ZIP
  * an invalid licence key is refused with a readable message

    LD_LIBRARY_PATH=... python3 tests/e2e.py

Exit code 0 means every check passed. Prints one line per check and writes
tests/out/results.json plus screenshots.
"""
import json
import subprocess
import sys
import time
import zipfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
FIX = HERE / "fixtures"
OUT = HERE / "out"
OUT.mkdir(parents=True, exist_ok=True)
URL = "file://" + str(ROOT / "index.html")
UNIT = "file://" + str(HERE / "unit.html")
EXE = "/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome"

checks = []


def check(name, ok, detail=""):
    checks.append({"name": name, "pass": bool(ok), "detail": str(detail)})
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def exif_of(path):
    with Image.open(path) as im:
        ex = im.getexif()
        gps = ex.get_ifd(0x8825)
        return dict(ex), bool(gps)


def size_of(path):
    with Image.open(path) as im:
        return im.size, im.mode


def wait_ready(page, n, timeout=60000):
    page.wait_for_function(
        """(n) => {
            const rows = document.querySelectorAll('.file-row');
            if (rows.length < n) return false;
            const done = document.querySelectorAll('.file-row .state.ready, .file-row .state.error').length;
            return done === rows.length && document.documentElement.dataset.settled === '1';
        }""",
        arg=n,
        timeout=timeout,
    )


def row_text(page, index):
    return page.eval_on_selector_all(
        ".file-row", "(rows) => rows.map(r => r.innerText.replace(/\\s+/g, ' ').trim())"
    )[index]


def download_row(page, index, name):
    path = OUT / name
    links = page.query_selector_all(".file-row .download")
    href = links[index].get_attribute("href")
    suggested = links[index].get_attribute("download")
    if not href:
        return None, None
    with page.expect_download() as info:
        links[index].click()
    info.value.save_as(str(path))
    return path, suggested


def main():
    results = {"checks": checks}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=EXE, args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page = context.new_page()
        console_errors = []
        page.on("pageerror", lambda e: console_errors.append(str(e)))
        page.on(
            "console",
            lambda m: console_errors.append(m.text)
            if m.type == "error" and "Failed to load resource" not in m.text
            else None,
        )
        requests = []
        page.on("request", lambda r: requests.append(r.url))

        # ---------- unit tests ----------
        page.goto(UNIT)
        page.wait_for_function("window.__unitResults !== undefined", timeout=15000)
        unit = page.evaluate("window.__unitResults")
        check("unit assertions all pass (%d)" % unit["total"], unit["failed"] == 0,
              [r for r in unit["results"] if not r["pass"]])

        # ---------- page shape ----------
        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'", timeout=15000)
        h1 = page.eval_on_selector_all("h1", "els => els.length")
        check("one H1 on the page", h1 == 1, h1)
        check("title mentions the job",
              "resize" in page.title().lower() and "exif" in page.title().lower(), page.title())
        check("claim is the first line of the lede",
              page.inner_text(".hero .lede").split("\n")[0].startswith("No server upload"),
              page.inner_text(".hero .lede")[:80])
        page.screenshot(path=str(OUT / "app-empty.png"), full_page=False)

        # ---------- batch conversion (free) ----------
        files = [FIX / "photo-gps.jpg", FIX / "logo-alpha.png", FIX / "wide-banner.jpg", FIX / "tiny-icon.png"]
        page.set_input_files("#fileInput", [str(f) for f in files])
        wait_ready(page, 4)
        rows = [row_text(page, i) for i in range(4)]
        check("four rows converted", all(" ms" in r for r in rows), rows)
        summary = page.inner_text("#summary").replace("\n", " ")
        check("summary reports a saving", "saved" in summary, summary)

        before_http = [u for u in requests if u.startswith("http")]
        check("no network request while converting (free batch)", len(before_http) == 0, before_http[:5])

        # photo → webp (default): no EXIF, no GPS, original size
        photo_out, suggested = download_row(page, 0, "photo-gps-out.webp")
        check("photo output is named from the original", suggested == "photo-gps.webp", suggested)
        check("photo output is WebP", photo_out.read_bytes()[:4] == b"RIFF" and photo_out.read_bytes()[8:12] == b"WEBP")
        exif, has_gps = exif_of(photo_out)
        check("photo output has no EXIF", len(exif) == 0, exif)
        check("photo output has no GPS block", not has_gps)
        (w, h), mode = size_of(photo_out)
        check("photo keeps its pixel size without a resize", (w, h) == (1600, 1200), (w, h))
        check("WebP output is smaller than the JPEG original",
              photo_out.stat().st_size < (FIX / "photo-gps.jpg").stat().st_size,
              (photo_out.stat().st_size, (FIX / "photo-gps.jpg").stat().st_size))

        # ---------- JPEG round trip strips EXIF; transparency flattens ----------
        page.select_option("#format", "jpeg")
        wait_ready(page, 4)
        time.sleep(0.2)
        jpg_out, jpg_name = download_row(page, 0, "photo-gps-out.jpg")
        check("JPEG output name", jpg_name == "photo-gps.jpg", jpg_name)
        jexif, jgps = exif_of(jpg_out)
        check("JPEG output has no EXIF", len(jexif) == 0, jexif)
        check("JPEG output has no GPS block", not jgps)
        check("JPEG output is RGB (alpha flattened, not black)",
              size_of(jpg_out)[1] == "RGB", size_of(jpg_out)[1])

        logo_out, logo_name = download_row(page, 1, "logo-alpha-out.jpg")
        check("PNG→JPEG name follows the new format", logo_name == "logo-alpha.jpg", logo_name)

        # ---------- PNG keeps transparency and loses text chunks ----------
        page.select_option("#format", "png")
        wait_ready(page, 4)
        time.sleep(0.2)
        png_out, png_name = download_row(page, 1, "logo-alpha-out.png")
        _, pmode = size_of(png_out)
        check("PNG output keeps an alpha channel", pmode == "RGBA", pmode)
        check("PNG output has no text chunk from the original",
              b"PRIVATE-NOTE-SHOULD-NOT-SURVIVE" not in png_out.read_bytes())

        # ---------- resize by width, never upscale ----------
        page.select_option("#format", "webp")
        page.select_option("#resizeMode", "width")
        page.fill("#resizeValue", "800")
        page.dispatch_event("#resizeValue", "change")
        wait_ready(page, 4)
        time.sleep(0.2)
        wide_out, wide_name = download_row(page, 2, "wide-out.webp")
        (ww, wh), _ = size_of(wide_out)
        check("width resize hits 800 px", ww == 800, (ww, wh))
        check("width resize keeps the aspect ratio", wh == 200, (ww, wh))
        tiny_row = row_text(page, 3)
        check("a 120 px image is not upscaled", "120 × 80 → 120 × 80" in tiny_row, tiny_row)

        # ---------- Pro unlock (licence state, no network) ----------
        page.evaluate(
            """() => localStorage.setItem('imagelocal.license', JSON.stringify({
                 plan: 'pro', key: 'TEST-TEST-TEST-TEST',
                 verifiedAt: new Date().toISOString(), cache: null }))"""
        )
        page.reload()
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'")
        check("Pro badge shows after a verified key is stored", page.is_visible("#proBadge"))
        check("preset select is enabled for Pro", page.is_enabled("#preset"))
        check("watermark field is enabled for Pro", page.is_enabled("#watermark"))

        page.set_input_files("#fileInput", [str(FIX / "photo-gps.jpg"), str(FIX / "wide-banner.jpg")])
        wait_ready(page, 2)

        # ---------- preset: Shopify 2048 box ----------
        page.select_option("#preset", "shopify")
        wait_ready(page, 2)
        time.sleep(0.2)
        shop_out, shop_name = download_row(page, 1, "wide-shopify.webp")
        (sw, sh), _ = size_of(shop_out)
        check("Shopify preset fits the 2048 box", (sw, sh) == (2048, 512), (sw, sh))
        check("Shopify preset switches the format to WebP", shop_name.endswith(".webp"), shop_name)

        # ---------- watermark changes pixels ----------
        page.select_option("#preset", "")
        page.select_option("#resizeMode", "none")
        wait_ready(page, 2)
        base_out, _ = download_row(page, 0, "photo-nowm.webp")
        page.fill("#watermark", "DRAFT")
        page.select_option("#watermarkPos", "tiled")
        time.sleep(0.5)
        wait_ready(page, 2)
        wm_out, wm_name = download_row(page, 0, "photo-wm.webp")
        with Image.open(base_out) as a, Image.open(wm_out) as b:
            a = a.convert("RGB")
            b = b.convert("RGB")
            diff = sum(1 for pa, pb in zip(a.getdata(), b.getdata()) if pa != pb)
        check("watermark changes a large part of the image", diff > 20000, diff)
        check("watermark keeps the output name", wm_name == "photo-gps.webp", wm_name)

        # ---------- ZIP ----------
        with page.expect_download() as zinfo:
            page.click("#zipBtn")
        zpath = OUT / "batch.zip"
        zinfo.value.save_as(str(zpath))
        with zipfile.ZipFile(zpath) as z:
            names = z.namelist()
            bad = z.testzip()
            z.extractall(OUT / "zip")
        check("ZIP contains both outputs", len(names) == 2, names)
        check("ZIP is not corrupt", bad is None, bad)
        opened = []
        for n in names:
            try:
                with Image.open(OUT / "zip" / n) as im:
                    im.load()
                    opened.append(n)
            except Exception as err:  # noqa: BLE001
                opened.append("BAD:" + n + ":" + str(err))
        check("every ZIP member opens as an image", all(not o.startswith("BAD") for o in opened), opened)

        # ---------- Korean filename ----------
        page.set_input_files("#fileInput", [str(FIX / "사진 테스트.jpg")])
        wait_ready(page, 3)
        time.sleep(0.2)
        kr_link = page.query_selector_all(".file-row .download")[2]
        check("Korean filename is kept and transliterated cleanly",
              kr_link.get_attribute("download") == "사진-테스트.webp", kr_link.get_attribute("download"))

        # ---------- invalid licence key ----------
        page.evaluate("() => localStorage.removeItem('imagelocal.license')")
        page.reload()
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'")
        configured = page.evaluate("window.IL.license.CONFIG.productId")
        page.fill("#licenseInput", "0000-0000-0000-0000")
        page.click("#activateBtn")
        page.wait_for_function("document.querySelector('#licenseMsg').textContent.length > 0", timeout=20000)
        msg = page.inner_text("#licenseMsg")
        if configured:
            check("an unknown key is refused with a readable message",
                  ("does not recognise" in msg) or ("refunded" in msg), msg)
        else:
            check("no product is connected yet, so activation says so",
                  "no product" in msg.lower(), msg)
        check("a refused key leaves Pro off", not page.is_visible("#proBadge"))

        page.screenshot(path=str(OUT / "app-files.png"), full_page=False)
        page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
        page.screenshot(path=str(OUT / "page-ready.png"), full_page=True)

        http_after = [u for u in requests if u.startswith("http")]
        api_only = [u for u in http_after if "api.gumroad.com" not in u]
        check("the only external request was the licence check",
              len(api_only) == 0, api_only[:5])
        check("no JavaScript errors on the page", not console_errors, console_errors[:3])
        browser.close()

    failed = [c for c in checks if not c["pass"]]
    results["total"] = len(checks)
    results["failed"] = len(failed)
    (OUT / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print("\n%d checks, %d failed" % (len(checks), len(failed)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
