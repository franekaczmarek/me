"""In-process events between apps, so an app can react to another without the sender knowing it.

An app subscribes its handlers once at startup (`subscribe("task.completed", handler)`); the app
that owns the change calls `emit(...)` after saving it. Handlers run in order, synchronously.
"""

from collections import defaultdict
from collections.abc import Callable
from typing import Any

Handler = Callable[..., Any]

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
