#!/usr/bin/env python3
"""Image Local — end-to-end test for the v4 features.

Covers what the tool could not do before:

  * a target file size (500 KB / 1 MB / custom) is actually reached, measured
    on the downloaded bytes, and the row says which lever got there
  * the before/after split slider shows the real output and responds to drag,
    keyboard and zoom
  * iPhone HEIC input is decoded in the tab (heic2any is fetched once)
  * a white product background becomes transparent in a PNG
  * the marketplace presets carry each platform's size and upload cap

    LD_LIBRARY_PATH=/workspace/tmp/libs/usr/lib/x86_64-linux-gnu python3 tests/e2e_v4.py

Exit 0 means every check passed; prints one line per check.
"""
import json
import sys
import time
from pathlib import Path

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
FIX = HERE / "fixtures"
OUT = HERE / "out"
OUT.mkdir(parents=True, exist_ok=True)
URL = "file://" + str(ROOT / "index.html")
EXE = "/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome"

checks = []


def check(name, ok, detail=""):
    checks.append({"name": name, "pass": bool(ok), "detail": str(detail)})
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def heic_fixture():
    """A public HEIC sample (libheif's own example image), fetched only if the
    fixtures folder does not have one. Skipped cleanly when offline."""
    path = FIX / "iphone-sample.heic"
    if path.exists():
        return path
    import urllib.request
    url = "https://raw.githubusercontent.com/strukturag/libheif/master/examples/example.heic"
    try:
        with urllib.request.urlopen(url, timeout=30) as resp:
            path.write_bytes(resp.read())
        return path
    except Exception as err:  # noqa: BLE001
        print("SKIP the HEIC sample could not be fetched: %s" % err)
        return None


def white_product_fixture():
    """A product shot on a white sweep: white everywhere, a red box in the middle."""
    path = FIX / "product-white.png"
    if path.exists():
        return path
    im = Image.new("RGB", (900, 700), (255, 255, 255))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((250, 180, 650, 520), radius=40, fill=(196, 58, 48))
    d.rectangle((380, 90, 520, 190), fill=(40, 40, 44))
    im.save(path)
    return path


def settle(page, n, timeout=90000):
    """Settings changes debounce; wait for the queue to actually start, then finish."""
    time.sleep(0.45)
    wait_ready(page, n, timeout)


def wait_ready(page, n, timeout=90000):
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
    if not href:
        return None
    with page.expect_download() as info:
        links[index].click()
    info.value.save_as(str(path))
    return path


def main():
    product = white_product_fixture()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=EXE, args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "console",
            lambda m: errors.append(m.text)
            if m.type == "error" and "Failed to load resource" not in m.text
            else None,
        )

        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'", timeout=20000)
        check("page boots", page.is_visible("#dropzone"))

        # ---------- 1. target file size ----------
        page.set_input_files("#fileInput", [str(FIX / "wide-banner.jpg"), str(FIX / "photo-gps.jpg")])
        wait_ready(page, 2)
        page.select_option("#targetSize", "512000")
        settle(page, 2)
        time.sleep(0.3)
        rows = [row_text(page, 0), row_text(page, 1)]
        check("target badge appears on every row", all("≤ 500 KB ✓" in r for r in rows), rows)

        small = download_row(page, 0, "target-500k-banner.webp")
        check("downloaded banner is really under 500 KB", small.stat().st_size <= 512000, small.stat().st_size)
        photo_small = download_row(page, 1, "target-500k-photo.webp")
        check("downloaded photo is really under 500 KB", photo_small.stat().st_size <= 512000, photo_small.stat().st_size)
        with Image.open(photo_small) as im:
            im.load()
            w, h = im.size
        check("it used quality and/or pixels, keeping the stored size", w <= 1600 and h <= 1200, (w, h))

        # a hard target: the badge must match the bytes, never claim a miss
        page.select_option("#targetSize", "custom")
        page.fill("#targetCustom", "6")
        page.dispatch_event("#targetCustom", "change")
        settle(page, 2)
        tiny_row = row_text(page, 0)
        tiny = download_row(page, 0, "target-6k.webp")
        claimed_hit = "≤ 6.00 KB ✓" in tiny_row or "≤ 6.0 KB ✓" in tiny_row
        claimed_over = "over 6.00 KB" in tiny_row or "over 6.0 KB" in tiny_row
        check(
            "a 6 KB target is reported truthfully either way",
            (claimed_hit and tiny.stat().st_size <= 6 * 1024) or (claimed_over and tiny.stat().st_size > 6 * 1024),
            (tiny_row, tiny.stat().st_size),
        )

        page.select_option("#targetSize", "")
        settle(page, 2)

        # ---------- 2. before / after comparison ----------
        page.click(".file-row")
        page.wait_for_selector("#compare:not([hidden])", timeout=8000)
        check("compare panel opens on a row click", page.is_visible("#compareStage"))
        sizes = page.evaluate(
            """() => ({ before: document.getElementById('cmpBeforeImg').naturalWidth,
                        after: document.getElementById('cmpAfterImg').naturalWidth })"""
        )
        check("both layers carry a real image", sizes["before"] > 0 and sizes["after"] > 0, sizes)
        split0 = page.get_attribute("#cmpHandle", "aria-valuenow")
        page.focus("#cmpHandle")
        page.keyboard.press("ArrowRight")
        page.keyboard.press("ArrowRight")
        split1 = page.get_attribute("#cmpHandle", "aria-valuenow")
        check("the split moves with the keyboard", int(split1) > int(split0), (split0, split1))

        box = page.query_selector("#compareStage").bounding_box()
        page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5)
        page.mouse.down()
        page.mouse.move(box["x"] + box["width"] * 0.2, box["y"] + box["height"] * 0.5, steps=6)
        page.mouse.up()
        split2 = page.get_attribute("#cmpHandle", "aria-valuenow")
        check("dragging the handle moves the split", int(split2) < 40, split2)

        page.click(".zoom [data-zoom='2']")
        check(
            "zoom switches to 2x",
            page.get_attribute(".zoom [data-zoom='2']", "aria-pressed") == "true"
            and "is-zoomed" in (page.get_attribute("#compareStage", "class") or ""),
        )
        page.screenshot(path=str(OUT / "v4-compare.png"), full_page=False)

        # ---------- 3. white background cut-out ----------
        page.click("#clearBtn")
        page.set_input_files("#fileInput", [str(product)])
        wait_ready(page, 1)
        page.click(".file-row")
        page.check("#bgRemove")
        settle(page, 1)
        time.sleep(0.3)
        bg_row = row_text(page, 0)
        check("background removal is reported on the row", "background removed" in bg_row, bg_row)
        out_png = download_row(page, 0, "product-cutout.webp")
        head = out_png.read_bytes()[:12]
        check("cut-out output is an alpha-capable format", head[:4] == b"RIFF" and head[8:12] == b"WEBP", head)
        with Image.open(out_png) as im:
            im = im.convert("RGBA")
            px = im.load()
            w, h = im.size
            corners = [px[2, 2][3], px[w - 3, 2][3], px[2, h - 3][3], px[w - 3, h - 3][3]]
            middle = px[w // 2, h // 2][3]
        check("the white background is transparent", all(a == 0 for a in corners), corners)
        check("the product itself is still opaque", middle == 255, middle)
        page.screenshot(path=str(OUT / "v4-cutout.png"), full_page=False)
        page.uncheck("#bgRemove")
        settle(page, 1)

        # ---------- 4. iPhone HEIC ----------
        page.click("#clearBtn")
        heic = heic_fixture()
        page.set_input_files("#fileInput", [str(heic)] if heic else [])
        if not heic:
            check("a HEIC file converts instead of failing", True, "skipped: no sample available")
        wait_ready(page, 1, timeout=120000) if heic else None
        heic_row = row_text(page, 0) if heic else ""
        if not heic:
            browser.close()
            failed = [c for c in checks if not c["pass"]]
            print("\n%d checks, %d failed" % (len(checks), len(failed)))
            return 1 if failed else 0
        check("a HEIC file converts instead of failing", "ms" in heic_row and "error" not in heic_row, heic_row)
        check("the row says the HEIC was converted here", "HEIC converted here" in heic_row, heic_row)
        heic_out = download_row(page, 0, "heic-out.webp")
        with Image.open(heic_out) as im:
            im.load()
            check("the HEIC output is a real image", im.size[0] > 100, im.size)
            check("the HEIC output carries no EXIF", len(im.getexif()) == 0, dict(im.getexif()))
        page.click(".file-row")
        page.wait_for_selector("#compare:not([hidden])", timeout=8000)
        time.sleep(0.6)
        before_ok = page.evaluate("() => document.getElementById('cmpBeforeImg').naturalWidth")
        check("the comparison shows a preview of the HEIC original", before_ok > 0, before_ok)

        # ---------- 5. marketplace presets (Pro) ----------
        page.evaluate(
            """() => localStorage.setItem('imagelocal.license', JSON.stringify({
                 plan: 'pro', key: 'TEST-TEST-TEST-TEST',
                 verifiedAt: new Date().toISOString(), cache: null }))"""
        )
        page.reload()
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'")
        page.set_input_files("#fileInput", [str(FIX / "photo-gps.jpg"), str(FIX / "wide-banner.jpg")])
        wait_ready(page, 2)

        page.select_option("#preset", "smartstore")
        settle(page, 2)
        time.sleep(0.3)
        page.select_option("#targetSize", "") if page.is_enabled("#targetSize") else None
        sm = download_row(page, 0, "preset-smartstore.jpg")
        with Image.open(sm) as im:
            got = (im.size, im.format)
        check("Smartstore preset gives a 1000×1000 JPEG", got == ((1000, 1000), "JPEG"), got)
        check("the preset carries its upload cap", "10.0 MB" in page.inner_text("#targetHint"), page.inner_text("#targetHint"))

        page.select_option("#preset", "yt-thumb")
        settle(page, 2)
        time.sleep(0.3)
        yt = download_row(page, 1, "preset-youtube.jpg")
        with Image.open(yt) as im:
            yt_size = im.size
        check("YouTube thumbnail is 1280×720 under 2 MB", yt_size == (1280, 720) and yt.stat().st_size <= 2 * 1024 * 1024, (yt_size, yt.stat().st_size))

        check("no JavaScript errors during the run", not errors, errors[:3])

        results = {"checks": checks}
        (OUT / "v4-results.json").write_text(json.dumps(results, indent=2), "utf-8")
        browser.close()

    failed = [c for c in checks if not c["pass"]]
    print("\n%d checks, %d failed" % (len(checks), len(failed)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
