"""Release smoke tests: build real ZIPs and inspect the upload payload."""
from html import escape
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
EXPECTED = {
    "manifest.json", "background.js", "domains.js", "pro.js", "policy.js",
    "forms.js", "schema.json", "backup.js", "theme.js",
    "popup.html", "popup.js", "popup.css", "optimization.html",
    "rules.js", "pages.css", "icon16.png", "icon48.png",
    "icon128.png",
}


class PackageTest(unittest.TestCase):
    def test_release_archives(self):
        source = ROOT / "extension"
        manifest = json.loads((source / "manifest.json").read_bytes())
        with tempfile.TemporaryDirectory() as output:
            subprocess.run([sys.executable, str(ROOT / "tools/package.py"), "--output", output],
                           check=True)
            for variant, name in (("local", manifest["name"]), ("store", "RAM Saver & Monitor")):
                with self.subTest(variant=variant):
                    path = Path(output) / f"ram-saver-monitor-{manifest['version']}-{variant}.zip"
                    with ZipFile(path) as archive:
                        self.assertIsNone(archive.testzip())
                        self.assertCountEqual(archive.namelist(), EXPECTED)
                        packaged = json.loads(archive.read("manifest.json"))
                        self.assertEqual(packaged["name"], name)
                        self.assertEqual(packaged["action"]["default_title"], name)
                        self.assertIn(f"<title>{escape(name)}</title>", archive.read("popup.html").decode())
                        self.assertCountEqual(packaged["permissions"], [
                            "tabs", "alarms", "storage", "contextMenus", "scripting",
                        ])
                        self.assertEqual(packaged["optional_host_permissions"], [
                            "http://*/*", "https://*/*",
                        ])
                        self.assertEqual(packaged["storage"]["managed_schema"], "schema.json")
                        self.assertNotIn("optional_permissions", packaged)
                        self.assertNotIn("host_permissions", packaged)
                        for file in EXPECTED - {"manifest.json", "popup.html"}:
                            self.assertEqual(archive.read(file), (source / file).read_bytes())


if __name__ == "__main__":
    unittest.main()
