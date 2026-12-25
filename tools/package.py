"""Build and verify the local and Chrome Web Store ZIPs with standard Python."""
import argparse
from html import escape
import json
import re
from io import BytesIO
from pathlib import Path
from struct import unpack
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ROOT / "extension"
ICONS = {str(size): f"icon{size}.png" for size in (16, 48, 128)}
# Never recursively archive the working tree or a potential signing key.
FILES = ("manifest.json", "background.js", "domains.js", "pro.js", "policy.js",
         "forms.js", "schema.json", "backup.js", "theme.js",
         "popup.html", "popup.css", "popup.js", "optimization.html",
         "rules.js", "pages.css", *ICONS.values())


def read_extension():
    files = {}
    for name in FILES:
        path = EXTENSION / name
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Missing, linked or empty extension file: {name}")
        files[name] = path.read_bytes()

    manifest = json.loads(files["manifest.json"])
    if (manifest["manifest_version"] != 3 or
            not re.fullmatch(r"\d+(?:\.\d+){0,3}", manifest["version"]) or
            len(manifest["description"]) > 132 or
            manifest["background"]["service_worker"] != "background.js" or
            manifest["action"]["default_popup"] != "popup.html" or
            manifest["icons"] != ICONS or manifest["action"]["default_icon"] != ICONS):
        raise ValueError("Check the manifest metadata and packaged entry points")

    for size, name in ICONS.items():
        image = files[name]
        if (not image.startswith(b"\x89PNG\r\n\x1a\n") or
                unpack(">II", image[16:24]) != (int(size), int(size))):
            raise ValueError(f"Expected a {size}px PNG: {name}")
    return manifest, files


def build_zip(path, files):
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        for name, data in files.items():
            # Stable order and timestamps, independent of the checkout's mtimes.
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    with ZipFile(buffer) as archive:
        if archive.namelist() != list(FILES) or archive.testzip() is not None:
            raise ValueError("Package verification failed")
    path.write_bytes(buffer.getvalue())
    print(f"Verified {path} ({len(files)} files)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    output = parser.parse_args().output
    manifest, files = read_extension()
    output.mkdir(parents=True, exist_ok=True)
    base = f"ram-saver-monitor-{manifest['version']}"
    build_zip(output / f"{base}-local.zip", files)

    # The local build keeps the requested name. Avoid using a browser
    # trademark as part of the product name in the store listing.
    manifest["name"] = manifest["action"]["default_title"] = "RAM Saver & Monitor"
    files["manifest.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    title = f"<title>{escape(manifest['name'])}</title>".encode()
    files["popup.html"] = re.sub(b"<title>.*?</title>", title, files["popup.html"], count=1)
    build_zip(output / f"{base}-store.zip", files)


if __name__ == "__main__":
    main()
