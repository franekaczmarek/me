from collections.abc import Iterator

import pytest

from app.ecosystem import events


@pytest.fixture(autouse=True)
def clean_handlers() -> Iterator[None]:
    saved = {name: list(handlers) for name, handlers in events._handlers.items()}
    events._handlers.clear()
    yield
    events._handlers.clear()
    events._handlers.update(saved)


def test_emit_calls_every_subscribed_handler_in_order() -> None:
    calls: list[str] = []
    events.subscribe("task.completed", lambda task_id: calls.append(f"a:{task_id}") or "a")
    events.subscribe("task.completed", lambda task_id: calls.append(f"b:{task_id}") or "b")
    assert events.emit("task.completed", task_id="t1") == ["a", "b"]
    assert calls == ["a:t1", "b:t1"]


def test_emit_without_handlers_does_nothing() -> None:
    assert events.emit("nobody.listens", x=1) == []


def test_subscribing_twice_runs_the_handler_once_and_unsubscribe_removes_it() -> None:
    calls: list[int] = []

    def handler(n: int) -> None:
        calls.append(n)

    events.subscribe("e", handler)
    events.subscribe("e", handler)
    events.emit("e", n=1)
    events.unsubscribe("e", handler)
    events.unsubscribe("e", handler)  # already gone: no error
    events.emit("e", n=2)
    assert calls == [1]


def test_a_failing_handler_reaches_the_caller() -> None:
    def broken() -> None:
        raise RuntimeError("boom")

    events.subscribe("e", broken)
    with pytest.raises(RuntimeError, match="boom"):
        events.emit("e")


def test_emit_safely_logs_a_failing_handler_and_runs_the_rest(caplog: pytest.LogCaptureFixture) -> None:
    def broken(**_: object) -> None:
        raise RuntimeError("boom")

    events.subscribe("e", broken)
    events.subscribe("e", lambda **_: "ok")
    assert events.emit_safely("e", x=1) == ["ok"]
    assert "Handler broken of e failed" in caplog.text
