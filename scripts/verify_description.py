# /// script
# requires-python = ">=3.9"
# dependencies = ["msal", "requests"]
# ///
"""Check if Graph returns OneDrive descriptions. Only print private fields on explicit request."""

import argparse
import os
from urllib.parse import quote

from live_graph import GRAPH, login, read_json, run_probe


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.add_argument("--path", default="", help="Photo or folder in OneDrive")
    parser.add_argument("--show-metadata", action="store_true", help="Print names and descriptions")
    parser.add_argument("--show-drive-id", action="store_true", help="Print only the signed-in drive ID")
    args = parser.parse_args()
    token = login(os.environ["BU_CLIENT_ID"])
    if args.show_drive_id:
        print(read_json(token, GRAPH + "/me/drive?$select=id")["id"])
        return
    path = args.path.strip("/")
    url = GRAPH + "/me/drive/root" + (f":/{quote(path)}:" if path else "")
    fields = "?%24select=id,name,folder,description"
    item = read_json(token, url + fields)
    if "folder" in item:
        items = []
        url = f"{GRAPH}/me/drive/items/{item['id']}/children{fields}&%24top=200"
        while url:
            page = read_json(token, url)
            items.extend(page["value"])
            url = page.get("@odata.nextLink")
    else:
        items = [item]
    print(f"{len(items)} items, {sum(bool(i.get('description')) for i in items)} described")
    if args.show_metadata:
        for record in items[:80]:
            print(repr(record.get("name")), repr(record.get("description")))


if __name__ == "__main__":
    run_probe(main)
