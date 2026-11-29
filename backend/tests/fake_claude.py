"""Stand-in for the Anthropic client used by the Claude-backed endpoints."""

import json
from collections.abc import Iterator
from types import SimpleNamespace

import pytest

from app.core.auth import CurrentUserDep
from app.core.claude import get_claude, get_claude_if_set
from app.main import app


class FakeClaude:
    """Stands in for anthropic.Anthropic: records the request, returns a canned response or raises."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.result: object = None
        #: Replies for the next calls, in order; when empty, `result` answers every call.
        self.queue: list[object] = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.calls.append(kwargs)
        result = self.queue.pop(0) if self.queue else self.result
        if isinstance(result, Exception):
            raise result
        return result

    @staticmethod
    def _message(data: object, stop_reason: str) -> SimpleNamespace:
        text = data if isinstance(data, str) else json.dumps(data)
        return SimpleNamespace(stop_reason=stop_reason, content=[SimpleNamespace(type="text", text=text)], _request_id="req_1")

    def reply(self, data: object, stop_reason: str = "end_turn") -> None:
        self.result = self._message(data, stop_reason)

    def reply_next(self, data: object, stop_reason: str = "end_turn") -> None:
        """Queues a reply for one call (after any queued before it)."""
        self.queue.append(self._message(data, stop_reason))


@pytest.fixture
def claude() -> Iterator[FakeClaude]:
    fake = FakeClaude()
    # Keeps the real login check: the fake replaces only the API client.
    def override(user: CurrentUserDep) -> FakeClaude:
        return fake

    app.dependency_overrides[get_claude] = override
    app.dependency_overrides[get_claude_if_set] = override
    yield fake
    app.dependency_overrides.pop(get_claude, None)
    app.dependency_overrides.pop(get_claude_if_set, None)
