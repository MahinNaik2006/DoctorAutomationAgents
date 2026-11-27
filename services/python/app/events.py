from __future__ import annotations

import json
import queue
import threading
from collections.abc import Iterator
from typing import Any


_lock = threading.Lock()
_subscribers: set[queue.Queue[str]] = set()


def subscribe() -> queue.Queue[str]:
    sink: queue.Queue[str] = queue.Queue(maxsize=200)
    with _lock:
        _subscribers.add(sink)
    return sink


def unsubscribe(sink: queue.Queue[str]) -> None:
    with _lock:
        _subscribers.discard(sink)


def publish(kind: str, payload: dict[str, Any]) -> None:
    message = json.dumps({"type": kind, "payload": payload}, separators=(",", ":"))
    with _lock:
        sinks = list(_subscribers)
    for sink in sinks:
        try:
            sink.put_nowait(message)
        except queue.Full:
            unsubscribe(sink)


def stream() -> Iterator[str]:
    sink = subscribe()

    def generate() -> Iterator[str]:
        try:
            yield ": connected\n\n"
            while True:
                try:
                    message = sink.get(timeout=15)
                except queue.Empty:
                    yield ": ping\n\n"
                    continue
                yield f"data: {message}\n\n"
        finally:
            unsubscribe(sink)

    return generate()
