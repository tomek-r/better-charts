"""Tests for third_party_licences.py and appimage_sources.py; they need no network and no dpkg."""
import hashlib
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import appimage_sources as sources
import third_party_licences as notices


def write(path, text=""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def result(stdout="", returncode=0, stderr=""):
    return SimpleNamespace(stdout=stdout, returncode=returncode, stderr=stderr)


class TemporaryFolder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()


class FakeCargo:
    """Answers "cargo metadata" with the given crates, each as (name, dependency kind, files)."""

    def __init__(self, root, crates):
        packages = [{"id": "app", "name": "better-charts", "source": None}]
        deps = []
        for name, kind, files in crates:
            folder = root / "registry" / name
            folder.mkdir(parents=True)
            for file_name, text in files.items():
                write(folder / file_name, text)
            packages.append({
                "id": name, "name": name, "version": "1.0.0", "source": "registry", "license": "MIT",
                "repository": f"https://github.com/example/{name}", "license_file": None,
                "manifest_path": str(folder / "Cargo.toml"),
            })
            deps.append({"pkg": name, "dep_kinds": [{"kind": kind}]})
        nodes = [{"id": package["id"], "deps": []} for package in packages]
        nodes[0]["deps"] = deps
        self.stdout = json.dumps({"packages": packages, "resolve": {"nodes": nodes}})

    def __call__(self, args, cwd=None):
        return result(self.stdout)


class Licences(TemporaryFolder):
    def setUp(self):
        super().setUp()
        for name in ("rust", "webview2-loader", "webview2-loader-notice"):
            write(self.root / notices.LICENCES / "libraries" / f"{name}.txt", f"text of {name}\n")
        for _, _, _, file in notices.LAUNCHER:
            write(self.root / notices.LICENCES / file, f"text of {file}\n")
        write(self.root / notices.LICENCES / "system" / "LGPL-3.txt", "lesser licence\n")
        self.web({})

    def web(self, dependencies):
        write(self.root / "apps/desktop/package.json", json.dumps({"dependencies": dependencies}))

    def web_package(self, folder, files, **manifest):
        write(folder / "package.json", json.dumps({"version": "2.0.0", "license": "MIT", **manifest}))
        for name, text in files.items():
            write(folder / name, text)

    def generate(self, *crates):
        path = notices.main(self.root, FakeCargo(self.root, crates))
        return path.read_bytes().decode("utf-8")

    def test_only_normal_dependencies_are_listed(self):
        text = self.generate(
            ("shipped", None, {"LICENSE": "a"}), ("tested", "dev", {"LICENSE": "b"}),
            ("building", "build", {"LICENSE": "c"}))
        self.assertIn("shipped 1.0.0 / MIT / https://crates.io/crates/shipped/1.0.0", text)
        self.assertNotIn("tested", text)
        self.assertNotIn("building", text)

    def test_missing_and_empty_texts_stop_and_name_every_library(self):
        with self.assertRaises(SystemExit) as stop:
            self.generate(("bare", None, {}), ("hollow", None, {"LICENSE": " \n"}))
        for part in ("bare 1.0.0", "hollow 1.0.0", "MIT", "https://crates.io/crates/bare/1.0.0"):
            self.assertIn(part, str(stop.exception))

    def test_equal_texts_appear_once_under_all_names(self):
        text = self.generate(("one", None, {"LICENSE": "shared  text\n"}), ("two", None, {"COPYING": "shared\r\ntext"}))
        self.assertEqual(1, text.count("shared"))
        self.assertIn("Used by: one 1.0.0, two 1.0.0", text)
        self.assertNotIn("\r", text)

    def test_spdx_files_are_not_licence_texts(self):
        text = self.generate(("tagged", None, {"LICENSE.spdx": "spdx data", "LICENSE_MIT": "real text"}))
        self.assertNotIn("spdx data", text)
        self.assertIn("real text", text)

    def test_a_kept_file_supplies_a_missing_text(self):
        write(self.root / notices.LICENCES / "libraries/fancy-canvas.txt", "supplied canvas text")
        self.web({"fancy-canvas": "1"})
        self.web_package(self.root / "node_modules/fancy-canvas", {})
        self.assertIn("supplied canvas text", self.generate())

    def test_web_packages_are_resolved_like_node_does(self):
        store = self.root / "node_modules/.pnpm/parent/node_modules"
        self.web_package(store / "parent", {"LICENSE": "parent text"}, dependencies={"child": "1"})
        self.web_package(store / "child", {"NOTICE": "child text"})
        link = self.root / "apps/desktop/node_modules/parent"
        link.parent.mkdir(parents=True)
        link.symlink_to(store / "parent", target_is_directory=True)
        self.web({"parent": "1"})
        text = self.generate()
        self.assertIn("child 2.0.0 / MIT / https://www.npmjs.com/package/child/v/2.0.0", text)
        self.assertIn("child text", text)

    def test_fixed_entries_and_system_section_are_always_there(self):
        text = self.generate()
        for part in ("Rust standard library", "Microsoft Edge WebView2 loader",
                     "libfuse (in the Linux AppImage launcher)", "text of launcher/mimalloc.txt",
                     "System libraries in the Linux AppImage", "linux-appimage-sources.tar", "lesser licence"):
            self.assertIn(part, text)


class RealApplication(TemporaryFolder):
    def test_the_app_libraries_are_listed(self):
        libraries = notices.all_libraries(notices.ROOT, notices.run_command, offline=True)
        names = {library.name for library in libraries}
        self.assertLessEqual({"tauri", "react", "lightweight-charts", "selectors"}, names)
        notices.require_texts(libraries)


class FakeUbuntu:
    """Answers dpkg-query and apt-get for the packages in "owners": file name -> [(package, path)]."""

    def __init__(self, owners, failing_source=None):
        self.owners = owners
        self.failing_source = failing_source

    def __call__(self, args, cwd=None):
        if args[:2] == ["dpkg-query", "-S"]:
            names = [pattern.removeprefix("*/") for pattern in args[2:]]
            lines = ["diversion by dash from: /bin/sh"]
            lines += [f"{package}: {path}" for name in names for package, path in self.owners.get(name, [])]
            return result("\n".join(lines), returncode=1)
        if args[:2] == ["dpkg-query", "-W"]:
            return result("".join(f"{name}:arm64\t1.0-1\t{name}-src\t1.0\n" for name in args[3:]))
        if args[0] == "curl":
            write(Path(cwd) / args[args.index("-o") + 1], "source")
            return result()
        source = args[-1]
        if source.startswith(f"{self.failing_source}-src="):
            return result(returncode=100, stderr="not found")
        write(Path(cwd) / f"{source.replace('=', '_')}.tar.xz", "source")
        return result()


class Owners(unittest.TestCase):
    def choose(self, path, *candidates):
        return sources.choose_owners(path, list(candidates))

    def test_a_matching_folder_tail_wins(self):
        chosen = self.choose(
            "usr/lib/gio/modules/x.so",
            ("right", "/usr/lib/aarch64-linux-gnu/gio/modules/x.so"), ("wrong", "/usr/lib/x.so"))
        self.assertEqual(["right"], chosen)

    def test_the_normal_library_folders_win_over_others(self):
        chosen = self.choose(
            "usr/lib/libx.so", ("right", "/lib/x86_64-linux-gnu/libx.so"), ("wrong", "/opt/other/libx.so"))
        self.assertEqual(["right"], chosen)

    def test_all_owners_stay_when_still_ambiguous(self):
        chosen = self.choose("usr/lib/libx.so", ("b", "/opt/b/libx.so"), ("a", "/opt/a/libx.so"))
        self.assertEqual(["a", "b"], chosen)

    def test_dpkg_lines_may_name_several_packages(self):
        run = lambda args, cwd=None: result("libx:arm64, liby: /usr/lib/libx.so\nlocal diversion from: /x")
        self.assertEqual(
            {"libx.so": [("libx", "/usr/lib/libx.so"), ("liby", "/usr/lib/libx.so")]},
            sources.search_owners(run, ["libx.so"]))


class SourceArchive(TemporaryFolder):
    def setUp(self):
        super().setUp()
        self.appimage = self.root / "appimage"
        self.file = write(self.root / "app.AppImage", f"\0type2-runtime/commit/{sources.RUNTIME_COMMIT[:7]}\0")
        self.use_launcher_checksum(hashlib.sha256(b"source").hexdigest())
        self.docs = self.root / "doc"
        self.licences = self.root / "licences"
        write(self.appimage / "usr/lib/libx.so.1")
        (self.appimage / "usr/lib/libx.so").symlink_to("libx.so.1")
        write(self.appimage / "usr/lib/Better Charts/own.txt")
        write(self.appimage / "usr/lib/gio/modules/giomodule.cache")
        write(self.appimage / "usr/share/glib-2.0/schemas/a.xml")
        write(self.licences / "GPL-3.txt", "general licence")
        for package in ("libx", "libx-dev", "schemas"):
            write(self.docs / package / "copyright", "See /usr/share/common-licenses/GPL.\n")
        self.owners = {
            "libx.so.1": [("libx", "/usr/lib/libx.so.1")],
            "libx.so": [("libx-dev", "/usr/lib/libx.so")],
            "a.xml": [("schemas", "/usr/share/glib-2.0/schemas/a.xml")],
        }

    def use_launcher_checksum(self, checksum):
        patch = mock.patch.object(
            sources, "LAUNCHER_SOURCES", (("runtime.tar.gz", "https://example.com/runtime.tar.gz", checksum),))
        patch.start()
        self.addCleanup(patch.stop)

    def build(self, **fake):
        return sources.build(
            self.file, self.appimage, self.root / "out", FakeUbuntu(self.owners, **fake), self.docs, self.licences)

    def test_the_tar_holds_readme_copyrights_licences_and_sources(self):
        with tarfile.open(self.build()) as tar:
            names = sorted(tar.getnames())
            readme = tar.extractfile("README.txt").read().decode("utf-8")
        self.assertEqual([
            "README.txt", "copyright/libx-dev.txt", "copyright/libx.txt", "copyright/schemas.txt",
            "launcher/runtime.tar.gz", "licences/GPL-3.txt", "sources/libx-dev-src_1.0.tar.xz",
            "sources/libx-src_1.0.tar.xz", "sources/schemas-src_1.0.tar.xz"], names)
        self.assertIn("usr/lib/libx.so.1\tlibx 1.0-1\tlibx-src 1.0\n", readme)
        self.assertNotIn("own.txt", readme)
        self.assertNotIn("giomodule", readme)

    def assert_stops(self, *parts, **fake):
        with self.assertRaises(SystemExit) as stop:
            self.build(**fake)
        for part in parts:
            self.assertIn(part, str(stop.exception))
        self.assertFalse((self.root / "out" / sources.ARCHIVE).exists())

    def test_files_without_owner_stop_and_are_all_named(self):
        self.owners = {}
        self.assert_stops("usr/lib/libx.so.1", "usr/share/glib-2.0/schemas/a.xml")

    def test_an_unknown_common_licence_stops(self):
        write(self.docs / "libx/copyright", "/usr/share/common-licenses/BSD")
        self.assert_stops("libx: BSD")

    def test_a_missing_copyright_file_stops(self):
        (self.docs / "schemas/copyright").unlink()
        self.assert_stops("schemas")

    def test_a_failed_download_names_package_and_version(self):
        self.assert_stops("libx-src 1.0", "update", failing_source="libx")

    def test_another_launcher_version_stops(self):
        write(self.file, "type2-runtime/commit/0123abc")
        self.assert_stops("0123abc", sources.RUNTIME_COMMIT)

    def test_a_file_without_launcher_version_stops(self):
        write(self.file, "something else")
        self.assert_stops("app.AppImage", sources.RUNTIME_COMMIT)

    def test_a_launcher_source_with_other_content_stops(self):
        self.use_launcher_checksum("0" * 64)
        self.assert_stops("https://example.com/runtime.tar.gz")

    def test_version_suffixes_of_common_licences_are_understood(self):
        available = {"GPL-2", "GPL-3", "LGPL-3", "GFDL-1.3", "Apache-2.0"}
        for name, expected in (("GPL-2.0.", "GPL-2"), ("GPL-3+", "GPL-3"), ("LGPL", "LGPL-3"),
                               ("GFDL", "GFDL-1.3"), ("Apache-2.0", "Apache-2.0")):
            self.assertEqual(expected, sources.licence_file_name(name, available))


if __name__ == "__main__":
    unittest.main()
