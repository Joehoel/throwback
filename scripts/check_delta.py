# /// script
# requires-python = ">=3.9"
# dependencies = ["msal", "requests"]
# ///
"""Compare description coverage in two drive-wide delta requests. Live, read-only."""

import argparse
import os

from live_graph import GRAPH, login, read_json, run_probe


def crawl(token: str, url: str, label: str):
    total = with_desc = 0
    for _ in range(50):
        data = read_json(token, url)
        for item in data.get("value", []):
            if "folder" not in item:
                total += 1
                with_desc += bool(item.get("description"))
        url = data.get("@odata.nextLink")
        if not url:
            break
    print(f"[{label}] {total} files, {with_desc} with a description, more pages={bool(url)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True, help="Read the whole drive")
    parser.parse_args()
    token = login(os.environ["BU_CLIENT_ID"])
    url = f"{GRAPH}/me/drive/root/delta"
    crawl(token, url, "plain")
    crawl(token, url + "?%24select=id,name,description,file,photo,parentReference,deleted", "select")


if __name__ == "__main__":
    run_probe(main)
