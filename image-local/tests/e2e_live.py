#!/usr/bin/env python3
"""Image Local — verification against the deployed site.

Same checks that matter as the local E2E, but the page comes from
https://starlightweblab.com/image-local/ over HTTPS, so the licence check
talks to the real Gumroad product and the assets are the ones GitHub Pages
serves.

    LD_LIBRARY_PATH=... python3 tests/e2e_live.py
"""
import json
import sys
import zipfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
FIX = HERE / "fixtures"
OUT = HERE / "out"
OUT.mkdir(parents=True, exist_ok=True)
URL = "https://starlightweblab.com/image-local/"
EXE = "/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome"

checks = []


def check(name, ok, detail=""):
    checks.append({"name": name, "pass": bool(ok), "detail": str(detail)})
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def wait_ready(page, n, timeout=90000):
    page.wait_for_function(
        """(n) => document.querySelectorAll('.file-row').length >= n
                 && document.documentElement.dataset.settled === '1'""",
        arg=n,
        timeout=timeout,
    )


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=EXE, args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1440, "height": 980}, accept_downloads=True)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        requests = []
        page.on("request", lambda r: requests.append(r.url))

        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'", timeout=30000)
        check("live page boots", True, page.title())
        check("live page is HTTPS and canonical",
              page.get_attribute("link[rel=canonical]", "href") == "https://starlightweblab.com/image-local/",
              page.get_attribute("link[rel=canonical]", "href"))
        check("product id is wired into the live licence module",
              page.evaluate("window.IL.license.CONFIG.productId") == "4Vp6Kacr72fMO4wFtH8c4A==",
              page.evaluate("window.IL.license.CONFIG.productId"))

        # real batch on the live site (free tier)
        page.set_input_files("#fileInput", [str(FIX / "photo-gps.jpg"), str(FIX / "logo-alpha.png")])
        wait_ready(page, 2)
        before = [u for u in requests if u.startswith("http") and "starlightweblab.com" not in u]
        check("no third-party request while converting", len(before) == 0, before[:4])

        with page.expect_download() as info:
            page.click(".file-row .download")
        out = OUT / "live-photo.webp"
        info.value.save_as(str(out))
        with Image.open(out) as im:
            exif = im.getexif()
            gps = exif.get_ifd(0x8825)
            check("live output is WebP 1600×1200", im.size == (1600, 1200) and out.read_bytes()[:4] == b"RIFF", im.size)
            check("live output has no EXIF and no GPS", len(exif) == 0 and not gps, len(exif))

        # Pro state + ZIP on the live site
        page.evaluate(
            """() => localStorage.setItem('imagelocal.license', JSON.stringify({
                 plan: 'pro', key: 'A1B2-C3D4-E5F6-G7H8',
                 verifiedAt: new Date().toISOString(), cache: null }))"""
        )
        page.reload()
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'")
        check("Pro badge appears from a stored key", page.is_visible("#proBadge"))
        page.set_input_files("#fileInput", [str(FIX / "wide-banner.jpg"), str(FIX / "tiny-icon.png")])
        wait_ready(page, 2)
        with page.expect_download() as zinfo:
            page.click("#zipBtn")
        zpath = OUT / "live-batch.zip"
        zinfo.value.save_as(str(zpath))
        with zipfile.ZipFile(zpath) as z:
            names = z.namelist()
        check("live ZIP holds both files", len(names) == 2, names)

        # invalid key against the real Gumroad endpoint
        page.evaluate("() => localStorage.removeItem('imagelocal.license')")
        page.reload()
        page.wait_for_function("document.documentElement.dataset.imageLocalReady === '1'")
        page.fill("#licenseInput", "0000-0000-0000-0000")
        page.click("#activateBtn")
        page.wait_for_function("document.querySelector('#licenseMsg').textContent.length > 0", timeout=25000)
        check("Gumroad refuses an unknown key with a readable message",
              "does not recognise" in page.inner_text("#licenseMsg"), page.inner_text("#licenseMsg"))
        check("refused key leaves Pro off", not page.is_visible("#proBadge"))
        check("no JavaScript errors", not errors, errors[:3])

        page.screenshot(path=str(OUT / "live-hero.png"))
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT / "live-mobile.png"))
        browser.close()

    failed = [c for c in checks if not c["pass"]]
    (OUT / "results-live.json").write_text(json.dumps({"checks": checks, "failed": len(failed)}, ensure_ascii=False, indent=2))
    print("\n%d checks, %d failed" % (len(checks), len(failed)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
