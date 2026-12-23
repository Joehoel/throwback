"""Login and request boundaries for the optional OneDrive diagnostics."""

import sys

GRAPH = "https://graph.microsoft.com/v1.0"
AUTHORITY = "https://login.microsoftonline.com/consumers"


def login(client_id: str, *, write: bool = False) -> str:
    """Get fresh interactive consent. No script reads or persists a token cache."""
    import msal

    app = msal.PublicClientApplication(client_id, authority=AUTHORITY)
    flow = app.initiate_device_flow(scopes=["Files.ReadWrite" if write else "Files.Read"])
    if "user_code" not in flow:
        raise SystemExit("Microsoft device login unavailable")
    print(flow["message"], file=sys.stderr)
    result = app.acquire_token_by_device_flow(flow)
    if "access_token" not in result:
        raise SystemExit("Microsoft login failed")
    return result["access_token"]


def read_json(token: str, url: str) -> dict:
    import requests

    if not url.startswith(GRAPH + "/"):
        raise SystemExit("Invalid Graph continuation")
    response = requests.get(url, headers={"Authorization": f"Bearer {token}"},
                            timeout=60, allow_redirects=False)
    if response.status_code != 200:
        raise SystemExit(f"Graph HTTP {response.status_code}")
    return response.json()


def test_drive_token(client_id: str, expected_drive: str) -> str:
    if not expected_drive.strip():
        raise SystemExit("An explicit disposable test drive ID is required")
    token = login(client_id, write=True)
    if read_json(token, GRAPH + "/me/drive?$select=id").get("id") != expected_drive:
        raise SystemExit("Wrong drive. No files have been created.")
    return token


def run_probe(main):
    try:
        main()
    except Exception as exc:
        # requests exceptions can contain signed upload URLs, paths and opaque continuation tokens.
        raise SystemExit(f"Probe failed ({type(exc).__name__})") from None
