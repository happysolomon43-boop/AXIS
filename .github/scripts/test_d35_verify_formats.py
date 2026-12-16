import hashlib
import subprocess
import sys
import unittest
from unittest.mock import patch

import d35_verify_formats as verifier


EXPECTED = (
    b'{"docx_sha256":"558b1d2751d0f93907b271808ba4793c728d7009d5531c310255f68aa0e54184",'
    b'"epub_sha256":"9a2e4a6ff8bcb15d1abc93d0c2d14b9165f8825d40b62bac70d89edb57264fab",'
    b'"result":"verified"}\n'
)


class FormatProof(unittest.TestCase):
    def test_fixed_receipt_repeats_in_two_processes(self):
        command = [sys.executable, str(verifier.Path(verifier.__file__))]
        for _ in range(2):
            proc = subprocess.run(command, capture_output=True, timeout=10)
            self.assertEqual(proc.returncode, 0)
            self.assertEqual(proc.stdout, EXPECTED)
            self.assertEqual(proc.stderr, b"")

    def test_wrong_identity_refuses_before_zip_and_leaves_sources_intact(self):
        docx = verifier.FIXTURES / "tracked-source.docx"
        epub = verifier.FIXTURES / "spine-source.epub"
        with patch.object(verifier.zipfile, "ZipFile") as open_zip:
            with self.assertRaises(verifier.FixtureIdentity):
                verifier.Package(docx, verifier.EPUB)
            open_zip.assert_not_called()
        self.assertEqual(hashlib.sha256(docx.read_bytes()).hexdigest(), verifier.DOCX)
        self.assertEqual(hashlib.sha256(epub.read_bytes()).hexdigest(), verifier.EPUB)

    def test_actual_package_shapes_and_source_text(self):
        with verifier.Package(verifier.FIXTURES / "tracked-source.docx", verifier.DOCX) as package:
            rows = verifier.read_docx(package)
        self.assertEqual(rows[1][3:], ("The red light stayed.", "The blue light stayed."))
        self.assertEqual([x[3] for x in rows if x[2]], ["North Lantern", "South Lantern"])
        with verifier.Package(verifier.FIXTURES / "spine-source.epub", verifier.EPUB) as package:
            title, rows = verifier.read_epub(package)
        self.assertEqual(title, "Lanterns")
        self.assertEqual([x[1:3] for x in rows], [
            ("frontmatter", "Lanterns"), ("bodymatter", "North Lantern"),
            ("bodymatter", "South Lantern")
        ])
        self.assertEqual(rows[1][3], ("Café by the shore.",))

    def test_extra_argument_refuses_without_opening_any_fixture(self):
        with patch.object(verifier, "verify") as verify:
            with patch("sys.stderr") as err:
                self.assertEqual(verifier.main(["other-file"]), 2)
            verify.assert_not_called()
            err.write.assert_any_call("usage: d35_verify_formats.py")

    def test_missing_pinned_source_reports_fixed_invalid_error(self):
        with patch.object(verifier, "FIXTURES", verifier.FIXTURES / "not-present"):
            with patch("sys.stderr") as err, patch("sys.stdout") as out:
                self.assertEqual(verifier.main([]), 1)
            err.write.assert_any_call("D35_FIXTURE_INVALID")
            out.write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
