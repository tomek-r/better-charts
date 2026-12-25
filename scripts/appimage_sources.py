"""Writes linux-appimage-sources.tar: the source code and copyright notices of the system libraries in the AppImage,
and the source code of its launcher.

Usage, on the Ubuntu machine that built the AppImage:
appimage_sources.py <AppImage> <extracted AppImage> <output folder>
"""
import hashlib
import io
import os
import re
import sys
import tarfile
import tempfile
from dataclasses import dataclass
from pathlib import Path

from third_party_licences import LICENCES, ROOT, read_text, run_command

ARCHIVE = "linux-appimage-sources.tar"
APP_FOLDER = "usr/lib/Better Charts"
CACHES = {"loaders.cache", "giomodule.cache", "immodules.cache"}
LIBRARY_FOLDER = re.compile(r"(/usr)?/lib(/\w+-linux-gnu\w*)?")
COMMON_LICENCE = re.compile(r"/usr/share/common-licenses/([\w.+-]+)")
NEWEST = {"GPL": "GPL-3", "LGPL": "LGPL-3", "GFDL": "GFDL-1.3"}
BATCH = 200
# The packaging tool always downloads the newest runtime. For another version, compare its Makefile and
# scripts/common/install-dependencies.sh with this list and with LAUNCHER in third_party_licences.py.
RUNTIME_COMMIT = "fedfad51acc2860b2916a1eef32ba4a500ff31ef"
RUNTIME_VERSION = re.compile(rb"type2-runtime/commit/([0-9a-f]{7,40})")
RUNTIME_LIMIT = 4 * 1024 * 1024
LAUNCHER_SOURCES = (
    ("type2-runtime.tar.gz", f"https://github.com/AppImage/type2-runtime/archive/{RUNTIME_COMMIT}.tar.gz",
     "e27ea3c837e9c660e1a9a2993b673ae93bbb53077330efba8654031e302d4e8e"),
    ("fuse-3.15.0.tar.xz", "https://github.com/libfuse/libfuse/releases/download/fuse-3.15.0/fuse-3.15.0.tar.xz",
     "70589cfd5e1cff7ccd6ac91c86c01be340b227285c5e200baa284e401eea2ca0"),
    ("squashfuse-0.5.2.tar.gz", "https://github.com/vasi/squashfuse/archive/0.5.2.tar.gz",
     "db0238c5981dabbd80ee09ae15387f390091668ca060a7bc38047912491443d3"),
)
README = """Source code of the system libraries in the Better Charts Linux AppImage.

The AppImage takes these files unchanged from Ubuntu 22.04, apart from the library search path that the packaging
tool sets. sources/ holds the Ubuntu source packages, copyright/ the copyright notice of each binary package and
licences/ the licence texts that those notices refer to.

launcher/ holds the source of the AppImage's launcher, which contains libfuse (LGPL-2.1). type2-runtime.tar.gz has the
change made to libfuse and the scripts that build the launcher.

File in the AppImage, binary package and version, source package and version:

"""


@dataclass(frozen=True)
class Package:
    binary: str
    version: str
    source: str
    source_version: str


def system_files(appimage):
    """Paths, relative to the AppImage folder, of the files that come from system packages."""
    found = []
    for folder, folders, files in os.walk(appimage / "usr/lib"):
        relative = Path(folder).relative_to(appimage).as_posix()
        folders[:] = [name for name in folders if f"{relative}/{name}" != APP_FOLDER]
        links = [name for name in folders if Path(folder, name).is_symlink()]
        found += [f"{relative}/{name}" for name in files + links if name not in CACHES]
    schemas = appimage.glob("usr/share/glib-2.0/schemas/*.xml")
    return sorted(found + [path.relative_to(appimage).as_posix() for path in schemas])


def checked(run, args, cwd=None, accepted=(0,), failure=None):
    done = run(args, cwd=cwd)
    if done.returncode not in accepted:
        raise SystemExit(f"{failure or ' '.join(args[:2]) + ' failed'}\n{done.stderr}")
    return done.stdout


def search_owners(run, names):
    """File name -> [(package, installed path)] as "dpkg-query -S" reports them."""
    owners = {}
    for start in range(0, len(names), BATCH):
        patterns = ["*/" + re.sub(r"([*?\[\]\\])", r"\\\1", name) for name in names[start:start + BATCH]]
        # Exit code 1 only says that some pattern matched nothing; those files are reported later.
        for line in checked(run, ["dpkg-query", "-S", *patterns], accepted=(0, 1)).splitlines():
            packages, separator, path = line.partition(": /")
            if separator and not packages.startswith(("diversion ", "local diversion ")):
                path = "/" + path
                found = owners.setdefault(path.rsplit("/", 1)[1], [])
                found += [(package.split(":")[0], path) for package in packages.split(", ")]
    return owners


def choose_owners(file, candidates):
    tail = file.removeprefix("usr/lib/").removeprefix("usr/")
    same_tail = [item for item in candidates if "/" in tail and item[1].endswith("/" + tail)]
    usual = [item for item in candidates if LIBRARY_FOLDER.fullmatch(item[1].rsplit("/", 1)[0])]
    return sorted({package for package, _ in same_tail or usual or candidates})


def file_owners(run, files):
    found = search_owners(run, sorted({file.rsplit("/", 1)[1] for file in files}))
    owners = {file: choose_owners(file, found.get(file.rsplit("/", 1)[1], [])) for file in files}
    unowned = [file for file, packages in owners.items() if not packages]
    if unowned:
        raise SystemExit("No Debian package owns:\n" + "\n".join(unowned))
    return owners


def package_versions(run, binaries):
    fields = "${binary:Package}\\t${Version}\\t${source:Package}\\t${source:Version}\\n"
    lines = checked(run, ["dpkg-query", "-W", f"-f={fields}", *binaries]).splitlines()
    packages = {}
    for line in lines:
        binary, version, source, source_version = line.split("\t")
        binary = binary.split(":")[0]
        packages[binary] = Package(binary, version, source, source_version)
    return packages


def licence_file_name(reference, available):
    name = reference.rstrip(".+-")
    name = NEWEST.get(name, name)
    return name if name in available else name.removesuffix(".0")


def read_copyrights(binaries, doc_root, licences):
    """Package -> copyright file, after checking that every licence it refers to goes into the archive."""
    paths = {binary: doc_root / binary / "copyright" for binary in binaries}
    missing = [binary for binary, path in paths.items() if not path.is_file()]
    if missing:
        raise SystemExit("No copyright file for: " + ", ".join(missing))
    available = {path.stem for path in licences.glob("*.txt")}
    unknown = sorted({
        f"{binary}: {reference.rstrip('.')}"
        for binary, path in paths.items()
        for reference in COMMON_LICENCE.findall(read_text(path))
        if licence_file_name(reference, available) not in available
    })
    if unknown:
        raise SystemExit(f"Add these licence texts to {LICENCES / 'system'}:\n" + "\n".join(unknown))
    return paths


def download_sources(run, packages, folder):
    for source, version in sorted({(item.source, item.source_version) for item in packages}):
        checked(
            run, ["apt-get", "source", "--download-only", f"{source}={version}"], cwd=folder,
            failure=f"Could not download the source of {source} {version}. The Ubuntu archive keeps only the "
                    "newest version: update the packages of this machine first (sudo apt-get upgrade).")


def check_runtime(appimage_file):
    with appimage_file.open("rb") as stream:
        found = RUNTIME_VERSION.search(stream.read(RUNTIME_LIMIT))
    commit = found[1].decode("ascii") if found else "unknown"
    if not RUNTIME_COMMIT.startswith(commit):
        raise SystemExit(
            f"The launcher in {appimage_file.name} is version {commit}, not the reviewed {RUNTIME_COMMIT}. "
            "Review its sources and licences, then update RUNTIME_COMMIT and LAUNCHER_SOURCES.")


def download_launcher(run, folder):
    for name, url, checksum in LAUNCHER_SOURCES:
        checked(
            run, ["curl", "-fsSL", "--retry", "3", "-o", name, url], cwd=folder, failure=f"Could not download {url}")
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != checksum:
            raise SystemExit(f"Unexpected content: {url}")


def readme(owners, packages):
    rows = (
        f"{file}\t{item.binary} {item.version}\t{item.source} {item.source_version}\n"
        for file, binaries in owners.items()
        for item in map(packages.get, binaries)
    )
    return README + "".join(rows)


def write_archive(path, text, copyrights, licences, folders):
    with tarfile.open(path, "w", dereference=True) as tar:
        data = text.encode("utf-8")
        entry = tarfile.TarInfo("README.txt")
        entry.size = len(data)
        tar.addfile(entry, io.BytesIO(data))
        for binary, copyright_file in sorted(copyrights.items()):
            tar.add(copyright_file, f"copyright/{binary}.txt")
        for licence in sorted(licences.glob("*.txt")):
            tar.add(licence, f"licences/{licence.name}")
        for folder in folders:
            for download in sorted(folder.iterdir()):
                tar.add(download, f"{folder.name}/{download.name}")


def build(
        appimage_file, appimage, output, run=run_command, doc_root=Path("/usr/share/doc"),
        licences=ROOT / LICENCES / "system"):
    check_runtime(appimage_file)
    files = system_files(appimage)
    if not files:
        raise SystemExit(f"No system files in {appimage}; is it an extracted AppImage?")
    owners = file_owners(run, files)
    binaries = sorted({binary for packages in owners.values() for binary in packages})
    packages = package_versions(run, binaries)
    copyrights = read_copyrights(binaries, doc_root, licences)
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as downloads:
        folders = launcher, sources = [Path(downloads, name) for name in ("launcher", "sources")]
        for folder in folders:
            folder.mkdir()
        download_launcher(run, launcher)
        download_sources(run, packages.values(), sources)
        archive = output / ARCHIVE
        write_archive(archive, readme(owners, packages), copyrights, licences, folders)
    return archive


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    print(build(*map(Path, sys.argv[1:])))
