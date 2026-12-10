#!/usr/bin/env python3
"""Weekly health check for the four Starlight Web Lab sites.

Runs on GitHub Actions (see .github/workflows/site-health.yml) with the Python
standard library only, so there is nothing to install and nothing to pay for.

For each domain it checks:
  1. the home page answers 200 with HTML,
  2. /sitemap.xml answers 200, parses as a sitemap and lists at least one URL,
  3. /robots.txt answers 200, names a Sitemap and does not block everything,
  4. /llms.txt answers 200 with text that starts with a level-one heading,
  5. every URL listed in that site's sitemap answers 200.

Exit code 0 means everything passed. Exit code 1 means at least one check
failed, and the failing rows are printed in a table plus written to the file
named in --report (GitHub's job summary and the issue body read that file).

No third-party packages, no API keys, no writes to the sites.
"""

from __future__ import annotations

import argparse
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field

USER_AGENT = "StarlightWebLab-HealthCheck/1.0 (+https://starlightweblab.com/)"
TIMEOUT = 20
RETRIES = 3
BACKOFF = 3.0  # seconds; multiplied by the attempt number

# The four public domains this lab owns. Sub-paths are checked from each sitemap.
DOMAINS = [
    "https://starlightweblab.com",
    "https://schema.starlightweblab.com",
    "https://ltl.starlightweblab.com",
    "https://tariff.starlightweblab.com",
]

# A sitemap with more URLs than this is probably not ours; fail loudly instead of
# hammering a stranger's server.
MAX_SITEMAP_URLS = 200


@dataclass
class Result:
    target: str
    check: str
    ok: bool
    detail: str
    status: int | None = None


@dataclass
class Report:
    rows: list[Result] = field(default_factory=list)

    def add(self, result: Result) -> None:
        self.rows.append(result)
        mark = "ok  " if result.ok else "FAIL"
        code = f"{result.status}" if result.status is not None else "-"
        print(f"[{mark}] {code:>4}  {result.check:<18} {result.target}  {result.detail}")

    @property
    def failures(self) -> list[Result]:
        return [row for row in self.rows if not row.ok]

    @property
    def checked_urls(self) -> int:
        return sum(1 for row in self.rows if row.check == "page")


def fetch(url: str) -> tuple[int, bytes, dict[str, str]]:
    """GET a URL with retries. Returns (status, body, headers); status 0 on transport error."""
    last_error = ""
    for attempt in range(1, RETRIES + 1):
        request = urllib.request.Request(
            url,
            headers={"User-Agent": USER_AGENT, "Accept": "*/*", "Cache-Control": "no-cache"},
        )
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                body = response.read()
                return response.status, body, dict(response.headers)
        except urllib.error.HTTPError as error:
            body = b""
            try:
                body = error.read()
            except Exception:  # noqa: BLE001 - body is best effort
                pass
            # 4xx will not get better by retrying, except 429.
            if error.code != 429 and error.code < 500:
                return error.code, body, dict(error.headers or {})
            last_error = f"HTTP {error.code}"
        except Exception as error:  # noqa: BLE001 - transport, DNS, TLS, timeout
            last_error = f"{type(error).__name__}: {error}"
        if attempt < RETRIES:
            time.sleep(BACKOFF * attempt)
    return 0, b"", {"error": last_error}


def text_of(body: bytes) -> str:
    return body.decode("utf-8", errors="replace")


def check_home(domain: str, report: Report) -> None:
    status, body, headers = fetch(domain + "/")
    page = text_of(body)
    ok = status == 200 and "<html" in page.lower()
    detail = "HTML served" if ok else (headers.get("error") or f"content-type {headers.get('Content-Type', '?')}")
    report.add(Result(domain + "/", "home", ok, detail, status))


def check_sitemap(domain: str, report: Report) -> list[str]:
    url = domain + "/sitemap.xml"
    status, body, headers = fetch(url)
    page = text_of(body)
    if status != 200:
        report.add(Result(url, "sitemap", False, headers.get("error") or "not 200", status))
        return []
    if "<urlset" not in page:
        report.add(Result(url, "sitemap", False, "no <urlset> element", status))
        return []
    try:
        root = ET.fromstring(body)
    except ET.ParseError as error:
        report.add(Result(url, "sitemap", False, f"XML parse error: {error}", status))
        return []
    namespace = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
    locations = [node.text.strip() for node in root.iter(namespace + "loc") if node.text]
    if not locations:
        report.add(Result(url, "sitemap", False, "no <loc> entries", status))
        return []
    if len(locations) > MAX_SITEMAP_URLS:
        report.add(Result(url, "sitemap", False, f"{len(locations)} URLs, over the {MAX_SITEMAP_URLS} guard", status))
        return []
    report.add(Result(url, "sitemap", True, f"{len(locations)} URLs", status))
    return locations


def check_robots(domain: str, report: Report) -> None:
    url = domain + "/robots.txt"
    status, body, _ = fetch(url)
    page = text_of(body)
    if status != 200:
        report.add(Result(url, "robots", False, "not 200", status))
        return
    if "Sitemap:" not in page:
        report.add(Result(url, "robots", False, "no Sitemap: line", status))
        return
    # A blanket disallow for everything would remove the site from search.
    if re.search(r"(?im)^\s*user-agent:\s*\*\s*$[\s\S]{0,200}?^\s*disallow:\s*/\s*$", page):
        report.add(Result(url, "robots", False, "User-agent: * is blocked with Disallow: /", status))
        return
    report.add(Result(url, "robots", True, "crawlable, sitemap declared", status))


def check_llms(domain: str, report: Report) -> None:
    url = domain + "/llms.txt"
    status, body, _ = fetch(url)
    page = text_of(body)
    if status != 200:
        report.add(Result(url, "llms.txt", False, "not 200", status))
        return
    if not page.lstrip().startswith("#"):
        report.add(Result(url, "llms.txt", False, "does not start with a level-one heading", status))
        return
    report.add(Result(url, "llms.txt", True, f"{len(page.split())} words", status))


def check_pages(urls: list[str], report: Report) -> None:
    for url in urls:
        status, body, headers = fetch(url)
        page = text_of(body)
        if status == 200 and "<html" in page.lower():
            report.add(Result(url, "page", True, "", status))
        else:
            detail = headers.get("error") or "no HTML"
            report.add(Result(url, "page", False, detail, status))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", default="", help="write a markdown summary to this path")
    parser.add_argument("--only", nargs="*", default=None, help="limit to these domains")
    args = parser.parse_args()

    domains = [d for d in DOMAINS if not args.only or any(host in d for host in args.only)]
    report = Report()

    sitemaps: dict[str, list[str]] = {}
    for domain in domains:
        check_home(domain, report)
        sitemaps[domain] = check_sitemap(domain, report)
        check_robots(domain, report)
        check_llms(domain, report)

    for domain, urls in sitemaps.items():
        check_pages(urls, report)

    failures = report.failures
    print()
    print(f"{len(report.rows)} checks, {len(failures)} failed, {report.checked_urls} pages walked.")

    if args.report:
        write_report(args.report, report, domains, failures)
    return 0 if not failures else 1


def write_report(path: str, report: Report, domains: list[str], failures: list[Result]) -> None:
    lines = ["## Weekly site health", ""]
    if failures:
        lines.append(f"**{len(failures)} of {len(report.rows)} checks failed.**")
        lines += ["", "| Check | URL | Status | Detail |", "| --- | --- | --- | --- |"]
        for row in failures:
            lines.append(f"| {row.check} | {row.target} | {row.status or '-'} | {row.detail.replace('|', '/')} |")
    else:
        lines.append(
            f"All {len(report.rows)} checks passed across {len(domains)} domains "
            f"({report.checked_urls} pages walked from their sitemaps)."
        )
    lines += ["", "| Domain | Home | Sitemap | Robots | llms.txt | Pages |", "| --- | --- | --- | --- | --- | --- |"]
    for domain in domains:
        rows = [row for row in report.rows if row.target.startswith(domain)]
        by_check = {}
        for row in rows:
            bucket = row.check
            by_check[bucket] = by_check.get(bucket, True) and row.ok
        mark = lambda key: "ok" if by_check.get(key) else "**fail**"  # noqa: E731
        pages = [row for row in rows if row.check == "page"]
        failed_pages = sum(1 for row in pages if not row.ok)
        page_cell = f"{len(pages) - failed_pages}/{len(pages)}" if pages else "-"
        lines.append(
            f"| {domain.replace('https://', '')} | {mark('home')} | {mark('sitemap')} | "
            f"{mark('robots')} | {mark('llms.txt')} | {page_cell} |"
        )
    lines += ["", "Run by `.github/workflows/site-health.yml` (Python standard library only)."]
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    sys.exit(main())
