"""Check all source URLs in content/sources.json for broken links (link rot)."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "content" / "sources.json"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; OrganicResearchAtlasLinkChecker/2.0; +https://github.com/Saurav12das/organic-research-atlas)",
    "Accept": "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8",
}


def check_one(source, timeout):
    url = source["url"]
    for method in ("HEAD", "GET"):
        req = urllib.request.Request(url, headers=HEADERS, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return {"id": source["id"], "url": url, "status": resp.status, "state": "ok"}
        except urllib.error.HTTPError as exc:
            if method == "HEAD" and exc.code in (403, 405, 406, 501):
                continue
            # Many academic publishers (e.g. Elsevier/Wiley/Cambridge) return 403 to automated HTTP clients.
            state = "blocked" if exc.code in (403, 429) else "broken"
            return {"id": source["id"], "url": url, "status": exc.code, "state": state}
        except Exception as exc:
            if method == "HEAD":
                continue
            return {"id": source["id"], "url": url, "status": str(exc), "state": "broken"}
    return {"id": source["id"], "url": url, "status": "unknown", "state": "broken"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=int, default=15, help="Per-request timeout in seconds")
    parser.add_argument("--workers", type=int, default=8, help="Concurrent request count")
    parser.add_argument("--strict", action="store_true", help="Exit with code 1 if any hard-broken links are found")
    parser.add_argument("--markdown", help="Optional path to write a Markdown report")
    args = parser.parse_args()

    sources = json.loads(SOURCES.read_text(encoding="utf-8"))
    results = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(check_one, src, args.timeout) for src in sources]
        for fut in as_completed(futures):
            results.append(fut.result())

    results.sort(key=lambda r: ({"broken": 0, "blocked": 1, "ok": 2}[r["state"]], r["id"]))
    broken = [r for r in results if r["state"] == "broken"]
    blocked = [r for r in results if r["state"] == "blocked"]
    ok = [r for r in results if r["state"] == "ok"]

    lines = [
        f"Link check summary: {len(ok)} ok, {len(blocked)} bot-blocked (403/429), {len(broken)} broken (total {len(results)}).",
    ]
    if broken:
        lines.append("\n### Broken links")
        for r in broken:
            lines.append(f"- `{r['id']}` ({r['status']}): {r['url']}")
    if blocked:
        lines.append("\n### Bot-blocked (verify manually in browser)")
        for r in blocked:
            lines.append(f"- `{r['id']}` ({r['status']}): {r['url']}")

    report = "\n".join(lines) + "\n"
    print(report)
    if args.markdown:
        Path(args.markdown).write_text(report, encoding="utf-8")
    if args.strict and broken:
        sys.exit(1)


if __name__ == "__main__":
    main()
