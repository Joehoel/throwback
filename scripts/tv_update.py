"""Read-only checks for Throwback TV installations. No app data is copied."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

PACKAGE = "fyi.kuijper.throwback"
# Public signing certificate verified against GitHub releases v1.0.2 and v1.1.0.
RELEASE_CERT = "322327214e9a6486a787e3ff2602c0a620f7ef20aaf9af253358beeeba953d11"


class CheckError(Exception):
    """No installation is safe until the check succeeds."""


def build_tool(name: str) -> str:
    if executable := shutil.which(name):
        return executable
    roots = [os.getenv("ANDROID_HOME"), os.getenv("ANDROID_SDK_ROOT"),
             Path.home() / "Library/Android/sdk", Path.home() / "Android/Sdk"]
    for root in filter(None, roots):
        versions = [p for p in (Path(root) / "build-tools").glob("*")
                    if re.fullmatch(r"\d+\.\d+\.\d+", p.name) and (p / name).is_file()]
        if versions:
            return str(max(versions, key=lambda p: tuple(map(int, p.name.split(".")))) / name)
    raise CheckError(f"{name} ontbreekt. Installeer Android SDK Build Tools en stel ANDROID_HOME in.")


def output(*args: str) -> str:
    try:
        return subprocess.check_output(args, text=True, stderr=subprocess.PIPE, timeout=90)
    except (OSError, subprocess.SubprocessError, UnicodeError) as exc:
        raise CheckError(f"Controle met {Path(args[0]).name} mislukt. Controleer de APK en verbinding.") from exc


@dataclass(frozen=True)
class Apk:
    certificate: str
    version: int


def inspect_apk(path: Path, *, release: bool = False) -> Apk:
    report = output(build_tool("apksigner"), "verify", "--print-certs", str(path))
    # Build Tools 36 prints "Signer #1", 37 prints the signature scheme, e.g. "V2 Signer".
    certs = set(re.findall(
        r"^(?:V[\d.]+ )?Signer(?: #\d+|:) certificate SHA-256 digest: ([0-9a-f]{64})$",
        report, re.MULTILINE,
    ))
    if len(certs) != 1:
        raise CheckError("Geen eenduidig ondertekeningscertificaat gevonden.")
    cert = certs.pop()
    if release and cert != RELEASE_CERT:
        raise CheckError("De download is niet ondertekend met de vaste Throwback-releasekey.")
    manifest = output(build_tool("aapt2"), "dump", "badging", str(path))
    package = re.match(r"package: name='([^']+)' versionCode='(\d+)'", manifest)
    if not package or package[1] != PACKAGE:
        raise CheckError(f"Verwacht een APK voor {PACKAGE}.")
    return Apk(cert, int(package[2]))


def check_target(adb: str, target: str, candidate: Apk) -> str:
    device = (adb, "-s", target)
    # A successful full listing distinguishes a fresh TV from an unavailable package manager.
    packages = output(*device, "shell", "pm", "list", "packages", "-f").splitlines()
    if not any(line.startswith("package:/") and line.endswith("=android") for line in packages):
        raise CheckError("Kan de geïnstalleerde apps niet betrouwbaar bepalen.")
    paths = [line.removeprefix("package:").removesuffix("=" + PACKAGE)
             for line in packages if line.endswith("=" + PACKAGE)]
    if not paths:
        return "new"
    if len(paths) != 1 or not paths[0].startswith("/") or not paths[0].endswith(".apk"):
        raise CheckError("Kan het pad van de geïnstalleerde APK niet bepalen.")
    with tempfile.TemporaryDirectory() as folder:
        local = Path(folder) / "installed.apk"
        output(*device, "pull", paths[0], str(local))
        current = inspect_apk(local)
    if current.certificate != candidate.certificate:
        source = "de officiële GitHub-release" if current.certificate == RELEASE_CERT else "de oorspronkelijke ondertekeningssleutel"
        raise CheckError(f"Andere handtekening. Gebruik {source}. De bestaande app en koppeling blijven staan.")
    if current.version > candidate.version:
        raise CheckError(f"De tv heeft een nieuwere versie ({current.version} > {candidate.version}).")
    return "update"
