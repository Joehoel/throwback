# /// script
# requires-python = ">=3.9"
# dependencies = ["msal", "requests"]
# ///
"""Compare GET and folder delta for the first described photo in a test folder."""

import argparse
import os
from urllib.parse import quote

from live_graph import GRAPH, login, read_json, run_probe


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.add_argument("--path", required=True, help="Test folder in the signed-in drive")
    args = parser.parse_args()
    token = login(os.environ["BU_CLIENT_ID"])
    folder = read_json(token, f"{GRAPH}/me/drive/root:/{quote(args.path.strip('/'))}")
    parent = f"{GRAPH}/me/drive/items/{folder['id']}"
    children = read_json(token, parent + "/children?%24select=id,description,file,photo")
    item = next((i for i in children["value"] if i.get("description") and
                 ("photo" in i or i.get("file", {}).get("mimeType", "").startswith("image/"))), None)
    if not item:
        raise SystemExit("No described photo on the first page")
    direct = read_json(token, f"{GRAPH}/me/drive/items/{item['id']}")
    url = parent + "/delta"
    match = None
    while url:
        page = read_json(token, url)
        for change in page["value"]:
            if change["id"] == item["id"]:
                match = change
        url = page.get("@odata.nextLink")
    if match is None:
        raise SystemExit("No matching change")
    print(f"GET present={bool(direct.get('description'))}, delta present={bool(match.get('description'))}, "
          f"delta field returned={'description' in match}")


if __name__ == "__main__":
    run_probe(main)
