#!/usr/bin/env python3
"""Build Family Board with a pinned update key and stage a Velopack release."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import struct
import subprocess
import tempfile
import tomllib
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / "apps" / "desktop"
APP_ID = "ai.maxw.family-board"
VPK_VERSION = "1.2.161"
PLATFORMS = {
    ("Darwin", "arm64"): ("mac-arm64", "osx-arm64"),
    ("Darwin", "x86_64"): ("mac-x64", "osx-x64"),
    ("Windows", "AMD64"): ("win-x64", "win-x64"),
}


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def required(name):
    value = os.environ.get(name)
    if not value:
        raise SystemExit(f"Set {name} before packaging.")
    return value


def public_key(key):
    der = run("openssl", "pkey", "-in", str(key), "-pubout", "-outform", "DER",
              capture_output=True).stdout
    prefix = bytes.fromhex("302a300506032b6570032100")
    if not der.startswith(prefix) or len(der) != len(prefix) + 32:
        raise SystemExit("The feed signing key must be Ed25519.")
    return der[len(prefix):].hex()


def sign_feed(output, key, channel, version):
    feed_path = output / f"releases.{channel}.json"
    assets = json.loads(feed_path.read_bytes())["Assets"]
    releases = [
        asset for asset in assets
        if asset["Type"] == "Full" and asset["Version"] == version and asset["PackageId"] == APP_ID
    ]
    if len(releases) != 1:
        raise SystemExit("Velopack did not generate exactly one full package for this version.")
    asset = releases[0]
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*-full\.nupkg", asset["FileName"]):
        raise SystemExit("Invalid generated package filename.")
    package = output / asset["FileName"]
    with package.open("rb") as handle:
        asset["SHA256"] = hashlib.file_digest(handle, "sha256").hexdigest()
    if not 0 < package.stat().st_size <= 256 * 1024 * 1024:
        raise SystemExit("Update package is outside the app's permitted size range.")
    asset["Size"] = package.stat().st_size
    feed = json.dumps({"Assets": [asset]}, separators=(",", ":"), ensure_ascii=False)
    with tempfile.TemporaryDirectory() as tmp:
        message = Path(tmp) / "message"
        message.write_bytes(f"family-board-updates-v1:{channel}\n{feed}".encode())
        signature = run("openssl", "pkeyutl", "-sign", "-rawin", "-inkey", str(key),
                        "-in", str(message), capture_output=True).stdout
    if len(signature) != 64:
        raise SystemExit("Expected a 64-byte Ed25519 signature.")
    (output / "signed-release.json").write_text(
        json.dumps({"feed": feed, "signature": signature.hex()}), encoding="utf-8"
    )


def mac_app(root, binary, title, bundle_id, version):
    bundle = root / f"{title}.app"
    contents = bundle / "Contents"
    resources = contents / "Resources"
    resources.mkdir(parents=True)
    executables = contents / "MacOS"
    executables.mkdir()
    shutil.copy2(binary, executables / binary.name)
    icon = ROOT / "apps" / "ios" / "FamilyBoard" / "Resources" / "FamilyBoardIcon.icon"
    plist_path = root / "icons.plist"
    run("xcrun", "actool", "--compile", str(resources),
        "--platform", "macosx", "--target-device", "mac", "--minimum-deployment-target", "14.0",
        "--app-icon", icon.stem, "--output-partial-info-plist", str(plist_path), str(icon))
    metadata = plistlib.loads(plist_path.read_bytes())
    metadata.update({
        "CFBundleName": title, "CFBundleDisplayName": title,
        "CFBundleIdentifier": bundle_id, "CFBundleExecutable": binary.name,
        "CFBundlePackageType": "APPL", "CFBundleShortVersionString": version,
        "CFBundleVersion": version, "LSMinimumSystemVersion": "14.0",
        "NSHighResolutionCapable": True,
    })
    (contents / "Info.plist").write_bytes(plistlib.dumps(metadata))
    return bundle


def windows_icon(tmp):
    png = (DESKTOP / "assets" / "FamilyBoardIcon.png").read_bytes()
    if not png.startswith(b"\x89PNG\r\n\x1a\n") or struct.unpack(">II", png[16:24]) != (256, 256):
        raise SystemExit("The Windows icon fallback must be a 256×256 PNG.")
    ico = tmp / "FamilyBoardIcon.ico"
    ico.write_bytes(struct.pack("<HHHBBBBHHII", 0, 1, 1, 0, 0, 0, 0, 1, 32, len(png), 22) + png)
    return ico


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New staging directory; creates a platform subdirectory.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--test", action="store_true", help="Unsigned installer for local QA only. No live feed.")
    mode.add_argument("--local-app", action="store_true", help="Build a named, branded, local Mac app without an updater.")
    flags = parser.parse_args()
    if flags.local_app and platform.system() != "Darwin":
        parser.error("--local-app is a macOS option")
    target = PLATFORMS.get((platform.system(), platform.machine()))
    if target is None:
        raise SystemExit("Use a native Apple Silicon/Intel Mac or an x64 Windows machine.")
    channel, rid = target
    env = os.environ.copy()
    pack_id = APP_ID
    signing = []
    if flags.test or flags.local_app:
        # Keep QA installs and their cache separate from any family installation.
        pack_id += ".test"
        env.pop("FAMILY_BOARD_UPDATE_URL", None)
        env.pop("FAMILY_BOARD_UPDATE_PUBLIC_KEY", None)
    else:
        base = urlsplit(required("FAMILY_BOARD_UPDATE_URL"))
        if (base.scheme != "https" or not base.hostname or base.username or base.password
                or base.query or base.fragment):
            raise SystemExit("The update base must be a credential-free HTTPS directory URL.")
        key = Path(required("FAMILY_BOARD_UPDATE_SIGNING_KEY")).resolve(strict=True)
        derived = public_key(key)
        if required("FAMILY_BOARD_UPDATE_PUBLIC_KEY").lower() != derived:
            raise SystemExit("The signing key does not match the pinned public key.")
        env["FAMILY_BOARD_UPDATE_PUBLIC_KEY"] = derived
        if platform.system() == "Darwin":
            signing = [
                "--signAppIdentity", required("FAMILY_BOARD_MAC_APP_IDENTITY"),
                "--signInstallIdentity", required("FAMILY_BOARD_MAC_INSTALLER_IDENTITY"),
                "--notaryProfile", required("FAMILY_BOARD_MAC_NOTARY_PROFILE"),
            ]
            if not signing[1].startswith("Developer ID Application: ") or not signing[3].startswith("Developer ID Installer: "):
                raise SystemExit("Use Developer ID identities, not an Apple Development identity.")
        else:
            # Velopack uses the supplied local signing tool on Setup, Update and the app.
            signing = ["--signTemplate", required("FAMILY_BOARD_WINDOWS_SIGN_TEMPLATE")]
    for name in ("FAMILY_BOARD_UPDATE_SIGNING_KEY", "FAMILY_BOARD_WINDOWS_SIGN_TEMPLATE"):
        env.pop(name, None)

    vpk = shutil.which("vpk")
    if not flags.local_app:
        if not vpk:
            raise SystemExit(f"Install the packaging CLI: dotnet tool install -g vpk --version {VPK_VERSION}")
        if VPK_VERSION not in subprocess.check_output([vpk, "-H"], text=True):
            raise SystemExit(f"Use vpk {VPK_VERSION} to match the pinned Rust updater.")

    version = tomllib.loads((DESKTOP / "Cargo.toml").read_text())["package"]["version"]
    output = flags.output.resolve() / channel
    output.mkdir(parents=True, exist_ok=False)
    exe = "family-board-desktop.exe" if platform.system() == "Windows" else "family-board-desktop"
    title = "Family Board (Local Test)" if flags.test else "Family Board"
    with tempfile.TemporaryDirectory(prefix="family-board-pack-") as tmp:
        run("cargo", "build", "--release", "--locked", cwd=DESKTOP, env=env)
        target_dir = Path(json.loads(subprocess.check_output(
            ["cargo", "metadata", "--offline", "--no-deps", "--format-version", "1"],
            cwd=DESKTOP, env=env))["target_directory"])
        binary = target_dir / "release" / exe
        temp = Path(tmp)
        contents = temp / "files"
        contents.mkdir()
        extra = []
        if platform.system() == "Darwin":
            contents = mac_app(temp, binary, title, pack_id, version)
            if flags.local_app:
                app = output / contents.name
                shutil.copytree(contents, app)
                run("codesign", "--force", "--sign", "-", str(app))
                run("codesign", "--verify", "--strict", str(app))
                print(f"Built local Family Board app: {app}")
                return
        else:
            shutil.copy2(binary, contents / exe)
            extra = ["--icon", str(windows_icon(temp))]
        run(vpk, "--skip-updates", "pack", "--packId", pack_id, "--packVersion", version,
            "--packTitle", title, "--packDir", str(contents), "--mainExe", exe,
            "--outputDir", str(output), "--channel", channel, "--runtime", rid,
            "--delta", "None", *extra, *signing, env=env)
    if not flags.test:
        sign_feed(output, key, channel, version)
    print(f"Packaged {title} {version} for {channel}: {output}")


if __name__ == "__main__":
    main()
