"""Cross-platform exclusive nonblocking lock semantics."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from tools.file_lock import acquire_exclusive_nonblocking


ROOT = Path(__file__).resolve().parents[1]
CHILD = """
from pathlib import Path
import sys
from tools.file_lock import acquire_exclusive_nonblocking
with Path(sys.argv[1]).open("a+b") as lock:
    try:
        acquire_exclusive_nonblocking(lock)
    except BlockingIOError:
        raise SystemExit(23)
raise SystemExit(0)
"""


class PortableFileLockTests(unittest.TestCase):
    def test_second_process_cannot_acquire_held_lock_and_close_releases(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "run.lock"
            with path.open("a+b") as first:
                acquire_exclusive_nonblocking(first)
                blocked = subprocess.run(
                    [sys.executable, "-c", CHILD, str(path)],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(
                    blocked.returncode,
                    23,
                    msg=f"child unexpectedly acquired lock: {blocked.stdout} {blocked.stderr}",
                )
            with path.open("a+b") as second:
                acquire_exclusive_nonblocking(second)


if __name__ == "__main__":
    unittest.main()
