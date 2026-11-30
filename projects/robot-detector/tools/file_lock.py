"""Portable exclusive nonblocking file locks for research-runner guards."""
from __future__ import annotations

import errno
import os


if os.name == "nt":
    import msvcrt

    def acquire_exclusive_nonblocking(file):
        """Lock the first byte; closing the file handle releases the lock."""
        file.seek(0, os.SEEK_END)
        if file.tell() == 0:
            file.write(b"\\0")
            file.flush()
        file.seek(0)
        try:
            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            lock_errors = {
                errno.EACCES,
                errno.EAGAIN,
                errno.EDEADLK,
                errno.EWOULDBLOCK,
            }
            if exc.errno in lock_errors or getattr(exc, "winerror", None) in (33, 36):
                raise BlockingIOError(errno.EAGAIN, "exclusive file lock is already held") from exc
            raise
else:
    import fcntl

    def acquire_exclusive_nonblocking(file):
        """Use POSIX flock with the same nonblocking exclusive semantics."""
        fcntl.flock(file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
