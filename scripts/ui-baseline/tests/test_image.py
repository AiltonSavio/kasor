import io
import os
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import image  # noqa: E402


def layer(*entries):
    """A layer tar from (name, kind, data): kind is "file", "dir", "link" (data is the target) or "dev"."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, kind, data in entries:
            info = tarfile.TarInfo(name)
            if kind == "dir":
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            elif kind == "link":
                info.type, info.linkname = tarfile.SYMTYPE, data
                tar.addfile(info)
            elif kind == "dev":
                info.type = tarfile.CHRTYPE
                tar.addfile(info)
            else:
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
    buf.seek(0)
    return buf


class Layers(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(image.shutil.rmtree, self.root, True)

    def read(self, name):
        with open(os.path.join(self.root, name), "rb") as f:
            return f.read()

    def test_a_later_layer_replaces_and_deletes_what_an_earlier_one_wrote(self):
        image.unpack(layer(("etc", "dir", b""), ("etc/a", "file", b"one"), ("etc/b", "file", b"two")), self.root)
        image.unpack(layer(("etc/a", "file", b"three"), ("etc/.wh.b", "file", b"")), self.root)
        self.assertEqual(self.read("etc/a"), b"three")
        self.assertFalse(os.path.exists(os.path.join(self.root, "etc/b")))

    def test_an_opaque_folder_keeps_only_what_its_own_layer_wrote(self):
        image.unpack(layer(("opt", "dir", b""), ("opt/old", "file", b"x")), self.root)
        image.unpack(layer(("opt/new", "file", b"y"), ("opt/.wh..wh..opq", "file", b"")), self.root)
        self.assertEqual(sorted(os.listdir(os.path.join(self.root, "opt"))), ["new"])

    def test_devices_are_left_to_the_sandbox(self):
        image.unpack(layer(("dev", "dir", b""), ("dev/null", "dev", b"")), self.root)
        self.assertEqual(os.listdir(os.path.join(self.root, "dev")), [])

    def test_an_absolute_link_points_into_the_image_as_it_does_in_a_container(self):
        image.unpack(layer(("run", "dir", b""), ("var", "dir", b""), ("var/run", "link", "/run")), self.root)
        image.unpack(layer(("var/run/lock", "file", b"x")), self.root)
        self.assertEqual(self.read("run/lock"), b"x")

    def test_a_link_to_a_folder_of_this_machine_stays_in_the_image(self):
        outside = tempfile.mkdtemp()
        self.addCleanup(image.shutil.rmtree, outside, True)
        image.unpack(layer(("out", "link", outside)), self.root)
        image.unpack(layer(("out/planted", "file", b"x")), self.root)
        self.assertEqual(os.listdir(outside), [])
        self.assertEqual(self.read(outside.lstrip("/") + "/planted"), b"x")

    def test_a_link_that_climbs_stops_at_the_image_s_root(self):
        image.unpack(layer(("up", "link", "../../../.."),), self.root)
        image.unpack(layer(("up/planted", "file", b"x")), self.root)
        self.assertEqual(self.read("planted"), b"x")
        self.assertFalse(os.path.exists(os.path.join(os.path.dirname(self.root), "planted")))

    def test_a_hard_link_resolves_its_target_in_the_image(self):
        image.unpack(layer(("bin", "link", "/usr/bin"), ("usr", "dir", b""), ("usr/bin", "dir", b""), ("usr/bin/a", "file", b"x")), self.root)
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w") as tar:
            info = tarfile.TarInfo("usr/bin/b")
            info.type, info.linkname = tarfile.LNKTYPE, "bin/a"
            tar.addfile(info)
        buf.seek(0)
        image.unpack(buf, self.root)
        self.assertEqual(self.read("usr/bin/b"), b"x")

    def test_a_layer_cannot_climb_out_by_name(self):
        with self.assertRaises(image.Problem):
            image.unpack(layer(("../planted", "file", b"x")), self.root)


class References(unittest.TestCase):
    def test_splits_a_pinned_reference(self):
        self.assertEqual(image.parse("mcr.microsoft.com/playwright:v1.65.1-noble@sha256:abc"),
                         ("mcr.microsoft.com", "playwright", "sha256:abc"))

    def test_refuses_a_reference_without_a_digest(self):
        with self.assertRaises(image.Problem):
            image.parse("mcr.microsoft.com/playwright:v1.65.1-noble")


if __name__ == "__main__":
    unittest.main()
