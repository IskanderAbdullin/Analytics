"""Lossless, versioned public ABIDES execution/L2 capture.

No network or simulation is started by this module. Public content identity is
separate from experiment roles and from any model's projected-feature digest.
Every returned row is retained, including ties and one-sided book states.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import sha256
import json
from numbers import Integral
from pathlib import Path
import re

from tools.public_abides_epoch_ns_clock import PINNED_REVISION, NS

SCHEMA = "robot-detector-abides-public-capture-v1"
MAX_ROWS = 100_000
MAX_BYTES = 100_000_000
MAX_INT = (1 << 63) - 1


class CaptureError(ValueError):
    """A public source artifact is incomplete, malformed or not lossless."""


def integer(value, *, minimum=0, maximum=MAX_INT):
    # np.integer is accepted at the engine boundary; floats and bools are not.
    if isinstance(value, bool) or not isinstance(value, Integral):
        raise CaptureError("NONINTEGRAL_PUBLIC_SOURCE_SCALAR")
    result = int(value)
    if not minimum <= result <= maximum:
        raise CaptureError("PUBLIC_SOURCE_SCALAR_OUT_OF_RANGE")
    return result


def midnight_ns(date):
    if type(date) is not str or re.fullmatch(r"[0-9]{8}", date) is None:
        raise CaptureError("INVALID_SIMULATION_DATE")
    try:
        day = datetime.strptime(date, "%Y%m%d").replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise CaptureError("INVALID_SIMULATION_DATE") from exc
    # No floating-point conversion of a nanosecond epoch.
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    origin = (day - epoch).days * 86_400 * NS
    if not 0 <= origin <= MAX_INT - 86_400 * NS:
        raise CaptureError("SIMULATION_DATE_OUTSIDE_INT64_CLOCK")
    return origin


@dataclass(frozen=True)
class PublicExecution:
    epoch_ns: int
    price_cents: int
    quantity: int
    aggressor_side: str


@dataclass(frozen=True)
class PublicBook:
    epoch_ns: int
    bids: tuple[tuple[int, int], ...]
    asks: tuple[tuple[int, int], ...]


@dataclass(frozen=True)
class PublicCapture:
    simulation_date: str
    requested_depth: int
    executions: tuple[PublicExecution, ...]
    books: tuple[PublicBook, ...]

    def payload(self):
        return {
            "schema_version": SCHEMA,
            "source_family": "ABIDES_SIMULATOR",
            "source_revision": PINNED_REVISION,
            "time_unit": "unix_epoch_nanoseconds",
            "simulation_date": self.simulation_date,
            "instrument": "ABM",
            "requested_depth_per_side": self.requested_depth,
            "execution_side_semantics": "aggressor_inverted_from_passive_source_side",
            "book_semantics": "ordered_event_driven_sparse_post_mutation_snapshots",
            "executions": [
                {"epoch_ns": t.epoch_ns, "price_cents": t.price_cents,
                 "quantity": t.quantity, "aggressor_side": t.aggressor_side}
                for t in self.executions
            ],
            "books": [{"epoch_ns": q.epoch_ns, "bids": q.bids, "asks": q.asks}
                      for q in self.books],
        }

    def canonical_bytes(self):
        return (json.dumps(self.payload(), sort_keys=True, separators=(",", ":"),
                           ensure_ascii=True, allow_nan=False) + "\n").encode("ascii")

    @property
    def content_sha256(self):
        return sha256(self.canonical_bytes()).hexdigest()

    @property
    def public_rows_sha256(self):
        """Conservative equality guard for complete observed rows, not source ID.

        Keep date, revision, instrument, semantics and every ordered row. The
        requested depth is an acquisition setting, not a row: two valid depth
        declarations can have exactly the same observed executions and books.
        The existing canonical artifact bytes and SHA-256 remain unchanged.
        """
        payload = self.payload()
        del payload["requested_depth_per_side"]
        raw = (json.dumps(payload, sort_keys=True, separators=(",", ":"),
                          ensure_ascii=True, allow_nan=False) + "\n").encode("ascii")
        return sha256(raw).hexdigest()

    def summary(self):
        ts = [x.epoch_ns for x in self.executions]
        qs = [x.epoch_ns for x in self.books]
        return {
            "schema_version": SCHEMA,
            "full_public_tape_sha256": self.content_sha256,
            "canonical_bytes": len(self.canonical_bytes()),
            "public_execution_rows": len(ts),
            "public_execution_quantity": sum(x.quantity for x in self.executions),
            "unique_execution_ns": len(set(ts)),
            "unique_execution_microsecond_buckets": len({t // 1000 for t in ts}),
            "ns_clusters_lost_by_microsecond_floor": len(set(ts)) - len({t // 1000 for t in ts}),
            "submicrosecond_execution_rows": sum(t % 1000 != 0 for t in ts),
            "public_book_rows": len(qs),
            "unique_book_ns": len(set(qs)),
            "one_sided_book_rows": sum(not q.bids or not q.asks for q in self.books),
            "locked_or_crossed_book_rows": sum(
                bool(q.bids and q.asks and q.bids[0][0] >= q.asks[0][0]) for q in self.books),
            "source_revision": PINNED_REVISION,
            "source_completeness_independently_attested": False,
            "physical_owner_identity_known": False,
            "real_market_fdr_known": False,
            "raw_rows_in_this_summary": False,
        }


def _levels(rows, *, depth, bid):
    if not isinstance(rows, (list, tuple)) or len(rows) > depth:
        raise CaptureError("INVALID_OR_EXCESSIVE_PUBLIC_BOOK_DEPTH")
    out = []
    for pair in rows:
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            raise CaptureError("INVALID_PUBLIC_LEVEL")
        price, qty = (integer(v, minimum=1) for v in pair)
        if out and (price >= out[-1][0] if bid else price <= out[-1][0]):
            raise CaptureError("DUPLICATE_OR_UNSORTED_PUBLIC_LEVEL")
        out.append((price, qty))
    return tuple(out)


def _clock(value, origin, previous):
    t = integer(value)
    if not origin <= t < origin + 86_400 * NS:
        raise CaptureError("PUBLIC_TIME_OUTSIDE_DECLARED_SIMULATION_DAY")
    if previous is not None and t < previous:
        raise CaptureError("PUBLIC_SOURCE_TIME_REGRESSION")
    return t


def capture_from_engine(trades, l2, *, simulation_date, requested_depth=5):
    """Read only the allowlisted public attributes of typed engine results."""
    depth = integer(requested_depth, minimum=1, maximum=100)
    origin = midnight_ns(simulation_date)
    if not isinstance(trades, (tuple, list)) or len(trades) > MAX_ROWS or l2 is None:
        raise CaptureError("MISSING_OR_EXCESSIVE_ENGINE_EXECUTION_RESULT")
    times, bids, asks = l2.times_ns, l2.bids, l2.asks
    if not 0 < len(times) <= MAX_ROWS or len(times) != len(bids) or len(times) != len(asks):
        raise CaptureError("UNRECONCILED_ENGINE_L2_ARRAY_LENGTHS")
    out_trades, out_books = [], []
    previous = None
    for trade in trades:
        t = _clock(trade.time_ns, origin, previous)
        side = trade.side
        if type(side) is not str or side not in ("BUY", "SELL"):
            raise CaptureError("UNKNOWN_ENGINE_PASSIVE_SIDE")
        out_trades.append(PublicExecution(t, integer(trade.price_cents, minimum=1),
                                         integer(trade.quantity, minimum=1),
                                         "SELL" if side == "BUY" else "BUY"))
        previous = t
    previous = None
    for t, bid, ask in zip(times, bids, asks):
        t = _clock(t, origin, previous)
        out_books.append(PublicBook(t, _levels(bid, depth=depth, bid=True),
                                   _levels(ask, depth=depth, bid=False)))
        previous = t
    return PublicCapture(simulation_date, depth, tuple(out_trades), tuple(out_books))


def capture_from_payload(payload):
    """Strict public-only decoder; unknown fields never reach model input."""
    from types import SimpleNamespace
    if type(payload) is not dict:
        raise CaptureError("INVALID_PUBLIC_CAPTURE_OBJECT")
    required = set(PublicCapture("20210205", 5, (), ()).payload())
    if set(payload) != required:
        raise CaptureError("PRIVATE_OR_UNKNOWN_PUBLIC_CAPTURE_FIELDS")
    constants = {
        "schema_version": SCHEMA, "source_family": "ABIDES_SIMULATOR",
        "source_revision": PINNED_REVISION, "time_unit": "unix_epoch_nanoseconds",
        "instrument": "ABM",
        "execution_side_semantics": "aggressor_inverted_from_passive_source_side",
        "book_semantics": "ordered_event_driven_sparse_post_mutation_snapshots",
    }
    if any(payload[k] != v or type(payload[k]) is not str for k, v in constants.items()):
        raise CaptureError("PUBLIC_CAPTURE_VERSION_OR_SEMANTICS_MISMATCH")
    executions, books = payload["executions"], payload["books"]
    if type(executions) is not list or type(books) is not list:
        raise CaptureError("INVALID_PUBLIC_CAPTURE_ARRAYS")
    if len(executions) > MAX_ROWS or not 0 < len(books) <= MAX_ROWS:
        raise CaptureError("PUBLIC_CAPTURE_ROW_BOUND_EXCEEDED")
    trades, times, bids, asks = [], [], [], []
    for row in executions:
        if type(row) is not dict or set(row) != {"epoch_ns", "price_cents", "quantity", "aggressor_side"}:
            raise CaptureError("PRIVATE_OR_MISSING_PUBLIC_EXECUTION_FIELDS")
        side = row["aggressor_side"]
        if type(side) is not str or side not in ("BUY", "SELL"):
            raise CaptureError("UNKNOWN_PUBLIC_AGGRESSOR_SIDE")
        trades.append(SimpleNamespace(time_ns=row["epoch_ns"], price_cents=row["price_cents"],
                                      quantity=row["quantity"], side="SELL" if side == "BUY" else "BUY"))
    for row in books:
        if type(row) is not dict or set(row) != {"epoch_ns", "bids", "asks"}:
            raise CaptureError("PRIVATE_OR_MISSING_PUBLIC_BOOK_FIELDS")
        times.append(row["epoch_ns"]); bids.append(row["bids"]); asks.append(row["asks"])
    return capture_from_engine(trades, SimpleNamespace(times_ns=times, bids=bids, asks=asks),
                               simulation_date=payload["simulation_date"],
                               requested_depth=payload["requested_depth_per_side"])


def _unique_json_keys(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise CaptureError("DUPLICATE_PUBLIC_JSON_KEY")
        out[key] = value
    return out


def read_capture(path, *, expected_sha256):
    path = Path(path)
    if type(expected_sha256) is not str or re.fullmatch(r"[0-9a-f]{64}", expected_sha256) is None:
        raise CaptureError("EXPECTED_PUBLIC_CONTENT_DIGEST_REQUIRED")
    if path.stat().st_size > MAX_BYTES:
        raise CaptureError("PUBLIC_CAPTURE_FILE_TOO_LARGE")
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != expected_sha256:
        raise CaptureError("PUBLIC_CAPTURE_CHECKSUM_MISMATCH")
    result = capture_from_payload(json.loads(raw, object_pairs_hook=_unique_json_keys))
    if result.canonical_bytes() != raw:
        raise CaptureError("PUBLIC_CAPTURE_ENCODING_NOT_CANONICAL")
    return result


def write_capture(path, capture):
    path = Path(path)
    # Decode before persistence, so even a manually constructed dataclass is checked.
    validated = capture_from_payload(json.loads(capture.canonical_bytes()))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as file:
        file.write(validated.canonical_bytes())
    return validated.content_sha256
