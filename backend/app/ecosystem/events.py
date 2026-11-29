"""In-process events between apps, so an app can react to another without the sender knowing it.

An app subscribes its handlers once at startup (`subscribe("task.completed", handler)`); the app
that owns the change calls `emit(...)` after saving it. Handlers run in order, synchronously.
"""

import logging
from collections import defaultdict
from collections.abc import Callable
from typing import Any

Handler = Callable[..., Any]

logger = logging.getLogger(__name__)

_handlers: defaultdict[str, list[Handler]] = defaultdict(list)


def subscribe(event: str, handler: Handler) -> None:
    if handler not in _handlers[event]:
        _handlers[event].append(handler)


def unsubscribe(event: str, handler: Handler) -> None:
    if handler in _handlers[event]:
        _handlers[event].remove(handler)


def emit(event: str, **payload: Any) -> list[Any]:
    """Calls every handler of `event` with the payload and returns their results in order."""
    return [handler(**payload) for handler in list(_handlers[event])]


def emit_safely(event: str, **payload: Any) -> list[Any]:
    """Like emit, but a failing handler is logged and skipped: the sender's own change already
    happened and must not fail because another app couldn't react to it."""
    results = []
    for handler in list(_handlers[event]):
        try:
            results.append(handler(**payload))
        except Exception:
            logger.exception("Handler %s of %s failed", getattr(handler, "__name__", handler), event)
    return results
