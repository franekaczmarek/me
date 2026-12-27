from datetime import date, timedelta
from uuid import uuid4

from app.apps.tasks.calendar.task_slots import Room, minus, schedule
from app.apps.tasks.todo.schemas import Task

MON = date(2027, 1, 4)


def day(n: int) -> date:
    return MON + timedelta(days=n)


def task(title: str, planned: date | None = None, minutes: int | None = 30, **fields) -> Task:
    return Task(**{
        "id": uuid4(), "title": title, "notes": "", "planned_date": planned, "deadline": None, "duration_min": minutes,
        "priority": "normal", "fixed_day": False, "status": "open", "completed_at": None, "first_planned_date": planned,
        "postponed_count": 0, "routine_id": None, "occurrence_date": None, "position": 0,
        "created_at": "2027-01-01T10:00:00Z", **fields,
    })


def rooms(*windows: list[tuple[int, int]]) -> list[Room]:
    return [Room(day(n), w) for n, w in enumerate(windows)]


def run(tasks: list[Task], found: list[Room]) -> tuple[dict, dict]:
    placed, unplaced = schedule(tasks, found, MON, 10)
    return {p.task.title: (p.day, p.start) for p in placed}, {u.task.title: u.reason for u in unplaced}


def test_urgent_then_important_then_by_deadline_with_breaks() -> None:
    tasks = [
        task("Someday"),
        task("Later", deadline=day(9)),
        task("Important", priority="high"),
        task("Due tomorrow", priority="low", deadline=day(1)),
    ]
    placed, unplaced = run(tasks, rooms([(1080, 1240)]))
    assert placed == {
        "Due tomorrow": (MON, 1080), "Important": (MON, 1120), "Later": (MON, 1160), "Someday": (MON, 1200),
    }
    assert unplaced == {}


def test_a_tight_block_gets_shorter_breaks() -> None:
    placed, _ = run([task("A"), task("B")], rooms([(1080, 1145)]))
    assert sorted(placed.values()) == [(MON, 1080), (MON, 1115)]


def test_a_task_keeps_its_day_then_goes_later_then_earlier() -> None:
    full = [(1080, 1110)]
    tasks = [task(t, day(1)) for t in "ABC"]
    placed, unplaced = run(tasks, rooms(full, full, full))
    assert [placed[t][0] for t in "ABC"] == [day(1), day(2), day(0)] and unplaced == {}


def test_deadlines_and_fixed_days_are_kept() -> None:
    tasks = [
        task("Fixed", day(1), fixed_day=True),
        task("Routine", day(1), routine_id=uuid4(), occurrence_date=day(1)),
        task("Due", deadline=day(1)),
    ]
    placed, unplaced = run(tasks, rooms([], [(1080, 1110)], [(600, 900)]))
    assert placed == {"Fixed": (day(1), 1080)}
    assert unplaced == {"Routine": "No room on its day", "Due": "No room before its deadline"}


def test_a_missed_deadline_or_day_takes_the_first_room() -> None:
    late = task("Late", day(-3), deadline=day(-1))
    assert run([late], rooms([], [(600, 700)]))[0] == {"Late": (day(1), 600)}


def test_too_long_and_no_chores_at_all() -> None:
    long = task("Paint the flat", minutes=300)
    assert run([long], rooms([(600, 660)]))[1] == {"Paint the flat": "Longer than any chores block (at most 60 min)"}
    assert run([long], rooms([]))[1] == {"Paint the flat": "There is no time for chores"}


def test_times_already_taken_and_round_starts() -> None:
    room = Room(MON, [(1082, 1200)], taken=[(1115, 1145)])
    assert run([task("A", minutes=20), task("B")], [room])[0] == {"B": (MON, 1155), "A": (MON, 1085)}


def test_reserved_time_is_left_for_the_day_s_own_tasks() -> None:
    busy = Room(MON, [(600, 660)], reserved=45)
    assert run([task("A")], [busy, Room(day(1), [(600, 660)])])[0] == {"A": (day(1), 600)}


def test_days_without_a_plan_give_only_the_day() -> None:
    placed, unplaced = run([task("A", minutes=60), task("B", minutes=None), task("C")], [Room(MON, None, left=100)])
    assert placed == {"A": (MON, None), "B": (MON, None)} and "C" in unplaced


def test_minus() -> None:
    assert minus([(0, 100), (200, 300)], [(50, 60), (90, 210), (299, 400)]) == [(0, 50), (60, 90), (210, 299)]
