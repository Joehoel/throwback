"""Offline checks for project docs, backup exclusions, credentials and release selection."""

import ast
import contextlib
import io
import re
import runpy
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch, MagicMock

import live_graph
import tv_update as tv

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"


class TvUpdateTests(unittest.TestCase):
    def inspect(self, signer, package=tv.PACKAGE, release=False):
        manifest = f"package: name='{package}' versionCode='10100' versionName='1.1.0'"
        with patch.object(tv, "build_tool", side_effect=str), \
                patch.object(tv, "output", side_effect=[signer, manifest]):
            return tv.inspect_apk(Path("throwback.apk"), release=release)

    def test_release_certificate(self):
        for prefix in ("Signer #1", "V2 Signer:"):
            report = f"{prefix} certificate SHA-256 digest: {tv.RELEASE_CERT}\n"
            self.assertEqual(self.inspect(report, release=True), tv.Apk(tv.RELEASE_CERT, 10100))
        with self.assertRaises(tv.CheckError):
            self.inspect(report, package="other.app")
        with self.assertRaises(tv.CheckError):
            self.inspect(report.replace(tv.RELEASE_CERT, "a" * 64), release=True)
        for ambiguous in ("", report + report.replace(tv.RELEASE_CERT, "a" * 64)):
            with self.assertRaises(tv.CheckError):
                self.inspect(ambiguous)

    def test_target_compatibility(self):
        system = "package:/system/framework/framework-res.apk=android\n"
        installed = system + f"package:/data/app/abc==/base.apk={tv.PACKAGE}\n"
        apk = tv.Apk(tv.RELEASE_CERT, 10100)
        with patch.object(tv, "output", return_value=system + installed.replace(tv.PACKAGE, tv.PACKAGE + ".fixture")):
            self.assertEqual(tv.check_target("adb", "tv", apk), "new")
        with patch.object(tv, "output", return_value=""):
            with self.assertRaises(tv.CheckError):
                tv.check_target("adb", "tv", apk)
        for current in (apk, tv.Apk(tv.RELEASE_CERT, 10002), tv.Apk("a" * 64, 1), tv.Apk(tv.RELEASE_CERT, 20000)):
            with self.subTest(current=current), patch.object(tv, "output", side_effect=[installed, ""]) as run, \
                    patch.object(tv, "inspect_apk", return_value=current):
                if current.certificate != apk.certificate or current.version > apk.version:
                    with self.assertRaises(tv.CheckError):
                        tv.check_target("adb", "tv", apk)
                else:
                    self.assertEqual(tv.check_target("adb", "tv", apk), "update")
                self.assertEqual(run.call_args.args[3:5], ("pull", "/data/app/abc==/base.apk"))

    def test_unreadable_installed_apk_blocks_update(self):
        listing = f"package:/system/framework/framework-res.apk=android\npackage:/data/base.apk={tv.PACKAGE}"
        with patch.object(tv, "output", side_effect=[listing, tv.CheckError("pull failed")]):
            with self.assertRaises(tv.CheckError):
                tv.check_target("adb", "tv", tv.Apk(tv.RELEASE_CERT, 10100))


class RepositoryTests(unittest.TestCase):
    def test_documentation_paths(self):
        for path in [ROOT / "README.md", *(ROOT / "docs").rglob("*.md")]:
            text = path.read_text()
            for link in re.findall(r"\]\(([^) #]+)", text):
                if ":" not in link:
                    self.assertTrue((path.parent / link).exists(), f"{path.name} links to {link}")
            for literal in re.findall(r"`((?:scripts|docs|\.github|android)/[\w./-]+\.(?:md|py|yml|sh|kt))`", text):
                self.assertTrue((ROOT / literal).is_file(), f"{path.name} refers to {literal}")

    def test_backup_rules(self):
        main = ROOT / "android/app/src/main"
        manifest = ET.parse(main / "AndroidManifest.xml").find("application")
        attr = "{http://schemas.android.com/apk/res/android}"
        self.assertEqual("false", manifest.get(attr + "allowBackup"))
        for key, modes in [("fullBackupContent", ["."]), ("dataExtractionRules", ["cloud-backup", "device-transfer"])]:
            resource = manifest.get(attr + key).removeprefix("@") + ".xml"
            xml = ET.parse(main / "res" / resource)
            for mode in modes:
                rules = {(e.get("domain"), e.get("path")) for e in xml.find(mode).findall("exclude")}
                self.assertIn(("database", "."), rules)
                self.assertIn(("sharedpref", "throwback_onedrive.xml"), rules)

    def test_script_syntax(self):
        for path in SCRIPTS.glob("*.py"):
            ast.parse(path.read_text(), filename=str(path))
        for path in SCRIPTS.glob("*.sh"):
            subprocess.run(["bash", "-n", str(path)], check=True)

    def test_live_probes_reject_missing_consent_before_login(self):
        for name in ("check_delta", "probe_delta_description", "verify_description", "verify_graph_upload_concurrency"):
            with self.subTest(script=name), patch.object(live_graph, "login") as login, \
                    patch.dict(sys.modules, {"PIL": MagicMock(), "requests": MagicMock()}), \
                    patch.object(sys, "argv", [name]), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as failure:
                    runpy.run_path(str(SCRIPTS / f"{name}.py"), run_name="__main__")
                self.assertEqual(2, failure.exception.code)
                login.assert_not_called()

    def test_mismatched_drive_cannot_start_the_upload_probe(self):
        with patch.object(live_graph, "login", return_value="token"), \
                patch.object(live_graph, "read_json", return_value={"id": "personal"}):
            with self.assertRaises(SystemExit):
                live_graph.test_drive_token("client", "disposable")

    def test_release_requires_exact_main_commit(self):
        with tempfile.TemporaryDirectory() as repo:
            def git(*args):
                return subprocess.check_output(["git", "-c", "user.email=test@example.invalid",
                    "-c", "user.name=Test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false",
                    "-c", "core.hooksPath=/dev/null", *args], cwd=repo, text=True).strip()

            def allowed(tag, revision):
                return subprocess.run([str(SCRIPTS / "verify-release.sh"), tag, revision],
                                      cwd=repo, capture_output=True).returncode == 0

            git("init", "--quiet")
            git("commit", "--allow-empty", "-m", "verified")
            main = git("rev-parse", "HEAD")
            git("update-ref", "refs/remotes/origin/main", main)
            git("tag", "v1.2.3")
            git("tag", "-a", "v1.2.4", "-m", "annotated")
            for tag in ["v1.2.3", "v1.2.4"]:
                self.assertTrue(allowed(tag, main))
            for tag in ["v1.100.0", "v0.0.0", "v1.2.3;exit", "v1.2.5"]:
                self.assertFalse(allowed(tag, main))
            git("commit", "--allow-empty", "-m", "unverified")
            other = git("rev-parse", "HEAD")
            git("tag", "v1.2.5")
            self.assertFalse(allowed("v1.2.5", other))
            self.assertFalse(allowed("v1.2.3", main))
            git("checkout", "--quiet", "--detach", main)
            self.assertFalse(allowed("v1.2.5", main))
            self.assertFalse(allowed("v1.2.3", other))

    def test_release_privileges(self):
        workflow = (ROOT / ".github/workflows/release.yml").read_text()
        verify, remainder = workflow.split("\n  sign:\n")
        sign, publish = remainder.split("\n  publish:\n")
        self.assertIn("workflow_dispatch:", verify)
        self.assertNotIn("push:", verify)
        self.assertIn("./scripts/check.sh", verify)
        self.assertIn("./scripts/verify-release.sh", verify)
        self.assertIn("needs: verify", sign)
        self.assertIn("environment: release", sign)
        self.assertIn(f'expected="{tv.RELEASE_CERT}"', sign)
        self.assertIn('if [[ "$actual" != "$expected" ]]', sign)
        self.assertNotIn("checkout@", sign)
        self.assertNotIn("gradlew", sign)
        self.assertNotIn("secrets.", verify + publish)
        self.assertNotIn("contents: write", verify + sign)
        self.assertIn("needs: [verify, sign]", publish)
        self.assertIn("--verify-tag", publish)
        for action in re.findall(r"uses: (\S+)", workflow):
            self.assertRegex(action, r"@[a-f0-9]{40}$")


if __name__ == "__main__":
    unittest.main()
