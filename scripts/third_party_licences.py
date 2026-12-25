"""Writes release-out/THIRD-PARTY-LICENCES.txt, the licences of the libraries inside the release installers."""
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LICENCES = Path("apps/desktop/src-tauri/licenses")
TARGETS = ("x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu", "aarch64-apple-darwin", "x86_64-apple-darwin")
TEXT_FILE = re.compile(r"(licen[cs]e|copying|copyright|notice|unlicense|third-party-notices)([-_.].*)?", re.I)
# For libraries published without a text, by repository or package name.
SUPPLIED = {
    "github.com/madsmtm/objc2": "libraries/objc2.txt",
    "github.com/wravery/webview2-rs": "libraries/webview2-rs.txt",
    "github.com/OpenByteDev/dlopen2": "libraries/dlopen2.txt",
    "github.com/dropbox/rust-alloc-no-stdlib": "libraries/alloc-stdlib.txt",
    "github.com/knurling-rs/defmt": "libraries/defmt.txt",
    "github.com/servo/stylo": "system/MPL-2.0.txt",
    "libappindicator-sys": "libraries/libappindicator.txt",
    "fancy-canvas": "libraries/fancy-canvas.txt",
    "@tauri-apps/plugin-dialog": "libraries/tauri-plugins.txt",
    "@tauri-apps/plugin-opener": "libraries/tauri-plugins.txt",
}
# The launcher that the packaging tool adds to the AppImage. Its runtime is one program with the libraries inside;
# upstream's list leaves out mimalloc. appimage_sources.py stops when the runtime is not the version reviewed here.
LAUNCHER = (
    ("AppImage runtime", "MIT", "https://github.com/AppImage/type2-runtime", "launcher/appimage-runtime.txt"),
    ("AppRun", "MIT", "https://github.com/AppImage/AppImageKit", "launcher/appimagekit.txt"),
    ("libfuse", "LGPL-2.1-only", "https://github.com/libfuse/libfuse", "system/LGPL-2.1.txt"),
    ("linuxdeploy", "MIT", "https://github.com/linuxdeploy/linuxdeploy", "launcher/linuxdeploy.txt"),
    ("linuxdeploy-plugin-gtk", "MIT", "https://github.com/linuxdeploy/linuxdeploy-plugin-gtk",
     "launcher/linuxdeploy-plugin-gtk.txt"),
    ("mimalloc", "MIT", "https://github.com/microsoft/mimalloc", "launcher/mimalloc.txt"),
    ("musl libc", "MIT", "https://musl.libc.org", "launcher/musl.txt"),
    ("squashfuse", "BSD-2-Clause", "https://github.com/vasi/squashfuse", "launcher/squashfuse.txt"),
    ("zlib", "Zlib", "https://zlib.net", "launcher/zlib.txt"),
    ("zstd", "BSD-3-Clause", "https://github.com/facebook/zstd", "launcher/zstd.txt"),
)
INTRODUCTION = "Better Charts contains the third-party software listed below, under the licences that follow."
SYSTEM_INTRODUCTION = """System libraries in the Linux AppImage

Only the Linux AppImage contains these libraries (WebKitGTK, GTK, GLib and others). They come unchanged from
Ubuntu 22.04, apart from the library search path that the packaging tool sets. Their copyright notices are inside
the AppImage in usr/share/doc and, complete, together with the source code, in the file "linux-appimage-sources.tar"
on the same GitHub release page (https://github.com/tomek-r/better-charts/releases). The libraries are separate
files which you may replace: extract the AppImage with --appimage-extract.

The full texts of their licences follow."""
RULE = "-" * 100


@dataclass(frozen=True)
class Library:
    name: str
    version: str
    licence: str
    address: str
    texts: tuple

    @property
    def label(self):
        return f"{self.name} {self.version}".rstrip()


def run_command(args, cwd=None):
    return subprocess.run(args, cwd=cwd, capture_output=True, encoding="utf-8", errors="replace", check=False)


def read_text(path):
    return path.read_text(encoding="utf-8-sig", errors="replace")


def present(paths):
    return tuple(text for text in map(read_text, paths) if text.strip())


def package_texts(folder, declared=None):
    paths = {
        path for path in folder.iterdir()
        if path.is_file() and TEXT_FILE.fullmatch(path.name) and path.suffix.lower() != ".spdx"
    }
    if declared:
        paths.add(folder / declared)
    return present(sorted(paths))


def supplied_texts(root, *keys):
    return present([root / LICENCES / SUPPLIED[key] for key in keys if key in SUPPLIED])


def repository_key(url):
    return re.sub(r"^\w+://|(\.git)?/*$", "", url or "")


def shipped_packages(metadata):
    """The published crates reachable from the app over normal dependencies."""
    packages = {package["id"]: package for package in metadata["packages"]}
    nodes = {node["id"]: node for node in metadata["resolve"]["nodes"]}
    pending = [key for key, package in packages.items() if package["name"] == "better-charts"]
    reached = set()
    while pending:
        key = pending.pop()
        if key not in reached:
            reached.add(key)
            pending += [
                dep["pkg"] for dep in nodes[key]["deps"] if any(kind["kind"] is None for kind in dep["dep_kinds"])
            ]
    return {key: packages[key] for key in reached if packages[key]["source"]}


def cargo_metadata(run, root, target, offline):
    args = ["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", target]
    done = run(args + ["--offline"] * offline, cwd=root)
    if done.returncode != 0:
        raise SystemExit(f"cargo metadata failed:\n{done.stderr}")
    return json.loads(done.stdout)


def crate_library(root, package):
    name, version = package["name"], package["version"]
    texts = package_texts(Path(package["manifest_path"]).parent, package["license_file"])
    return Library(
        name, version, package["license"] or "not stated", f"https://crates.io/crates/{name}/{version}",
        texts or supplied_texts(root, repository_key(package["repository"]), name))


def crate_libraries(run, root, offline):
    packages = {}
    for target in TARGETS:
        packages.update(shipped_packages(cargo_metadata(run, root, target, offline)))
    return [crate_library(root, package) for package in packages.values()]


def package_folder(name, start):
    for parent in (start, *start.parents):
        folder = parent / "node_modules" / name
        if (folder / "package.json").is_file():
            return folder.resolve()
    raise SystemExit(f"Web package {name} is not installed; run pnpm install")


def web_library(root, folder, manifest, name):
    version = manifest["version"]
    return Library(
        name, version, manifest.get("license", "not stated"), f"https://www.npmjs.com/package/{name}/v/{version}",
        package_texts(folder) or supplied_texts(root, name))


def web_libraries(root):
    app = (root / "apps/desktop").resolve()
    pending = [(name, app) for name in json.loads(read_text(app / "package.json")).get("dependencies", {})]
    libraries = {}
    while pending:
        name, start = pending.pop()
        folder = package_folder(name, start)
        if folder not in libraries:
            manifest = json.loads(read_text(folder / "package.json"))
            libraries[folder] = web_library(root, folder, manifest, name)
            pending += [(dependency, folder) for dependency in manifest.get("dependencies", {})]
    return list(libraries.values())


def fixed_libraries(root):
    folder = root / LICENCES / "libraries"
    launcher = [
        Library(f"{name} (in the Linux AppImage launcher)", "", licence, address, present([root / LICENCES / file]))
        for name, licence, address, file in LAUNCHER
    ]
    return launcher + [
        Library("Rust standard library", "", "MIT OR Apache-2.0", "https://github.com/rust-lang/rust",
                present([folder / "rust.txt"])),
        # The crate webview2-com-sys carries the loader as a finished file, linked into the Windows program.
        Library("Microsoft Edge WebView2 loader", "", "BSD-3-Clause",
                "https://www.nuget.org/packages/Microsoft.Web.WebView2",
                present([folder / "webview2-loader.txt", folder / "webview2-loader-notice.txt"])),
    ]


def all_libraries(root, run, offline=False):
    libraries = crate_libraries(run, root, offline) + web_libraries(root) + fixed_libraries(root)
    return sorted(libraries, key=lambda library: (library.name.lower(), library.version))


def require_texts(libraries):
    missing = [f"{item.label} ({item.licence}, {item.address})" for item in libraries if not item.texts]
    if missing:
        raise SystemExit("No licence text for:\n" + "\n".join(missing))


def distinct_texts(libraries):
    """Each text once, with the names using it; texts that differ only in whitespace are the same."""
    found = {}
    for library in libraries:
        for text in library.texts:
            _, users = found.setdefault("".join(text.split()), (text, []))
            if library.label not in users:
                users.append(library.label)
    return found.values()


def section(heading, text):
    return f"{RULE}\n{heading}\n{RULE}\n\n{text.strip()}"


def render(libraries, system_texts):
    listing = "\n".join(f"{item.label} / {item.licence} / {item.address}" for item in libraries)
    blocks = [INTRODUCTION, listing]
    blocks += [section(f"Used by: {', '.join(users)}", text) for text, users in distinct_texts(libraries)]
    blocks.append(SYSTEM_INTRODUCTION)
    blocks += [section(name, text) for name, text in system_texts]
    return "\n\n".join(blocks) + "\n"


def main(root=ROOT, run=run_command):
    libraries = all_libraries(root, run)
    require_texts(libraries)
    system = [(path.stem, read_text(path)) for path in sorted((root / LICENCES / "system").glob("*.txt"))]
    output = root / "release-out/THIRD-PARTY-LICENCES.txt"
    output.parent.mkdir(exist_ok=True)
    output.write_text(render(libraries, system), encoding="utf-8", newline="\n")
    return output


if __name__ == "__main__":
    print(main())
