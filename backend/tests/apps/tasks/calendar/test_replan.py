import random
from dataclasses import replace
from datetime import date, datetime, time, timedelta

import pytest

from app.apps.tasks.calendar.capacity import DayOff
from app.apps.tasks.calendar.plan_days import Block, Override, Plan, day_blocks
from app.apps.tasks.calendar.replan import Past, Result, Situation, replan
from app.apps.tasks.todo.schemas import Task
from tests.apps.tasks.calendar.test_task_slots import task

MON = date(2027, 1, 4)
SLEEP = [("sleep", "Sleep", 0, 420), ("sleep", "Sleep", 1380, 1440)]


def day(n: int) -> date:
    return MON + timedelta(days=n)


def week(*blocks: tuple, days: tuple[int, ...] = (1, 2, 3, 4, 5, 6, 7), importance: dict | None = None) -> Plan:
    """A plan with the same blocks on `days` (and sleep every night). Ids: title-weekday."""
    found = []
    for weekday in range(1, 8):
        for i, (kind, title, start, end) in enumerate([*SLEEP, *(blocks if weekday in days else ())]):
            block_id = f"{title}-{weekday}" if kind != "sleep" else f"sleep{i}-{weekday}"
            found.append(Block(block_id, weekday, kind, title, start, end, importance=(importance or {}).get(title, "normal")))
    return Plan("plan", date(2026, 1, 1), None, tuple(found))


def at(plan: Plan, n: int = 0, now: str = "20:00", tasks: list[Task] | None = None, **fields) -> Situation:
    hour, minute = map(int, now.split(":"))
    fields.setdefault("since", datetime.combine(day(n), time()))
    return Situation(day(n), hour * 60 + minute, [plan], fields.pop("days_off", []), fields.pop("events", {}), tasks or [], **fields)


def change(plan: Plan, *overrides: Override) -> Plan:
    return replace(plan, overrides=plan.overrides + overrides)


def tick(plan: Plan, block_id: str, *days: date) -> Plan:
    return replace(plan, blocks=tuple(replace(b, done_on=b.done_on | set(days)) if b.id == block_id else b for b in plan.blocks))


def moves(result: Result) -> list[tuple]:
    return [(c.title, c.from_day, c.from_min, c.to_day, c.to_min) for c in result.changes]


def after(s: Situation, result: Result) -> Situation:
    """The situation once the changes are saved, the way the SQL function does it."""
    [plan] = s.plans
    overrides = list(plan.overrides)
    tasks = {str(t.id): t for t in s.tasks}
    for c in result.changes:
        for op in c.ops:
            to = op["after"]
            if op["type"] == "task":
                tasks[op["id"]] = Task(**{**tasks[op["id"]].model_dump(), **to})
                continue
            if op["type"] == "block":
                old = [o for o in overrides if o.block_id == op["id"] and str(o.day) == op["day"]]
                assert (op["before"] is None) == (not old)
                new = Override(f"o-{op['id']}-{op['day']}", date.fromisoformat(op["day"]), op["id"], to["start_min"], to["end_min"])
            else:
                old = [o for o in overrides if o.id == op["id"]]
                assert (op["before"] is None) == (not old)
                new = to and Override(
                    op["id"], date.fromisoformat(to["day"]), None, to["start_min"], to["end_min"], to["kind"], to["title"],
                    to["source_block_id"], date.fromisoformat(to["source_day"]) if to["source_day"] else None,
                )
            overrides = [o for o in overrides if o not in old] + ([new] if new else [])
    past = [Past(c.key, c.kind, c.title, c.from_day, c.from_min) for c in result.changes]
    return replace(s, plans=[replace(plan, overrides=tuple(overrides))], tasks=list(tasks.values()), past=s.past + past)


def settled(s: Situation) -> Result:
    """Runs it, and checks that a second run changes nothing more."""
    result = replan(s)
    assert replan(after(s, result)).changes == []
    return result


STUDY = ("study", "Study", 1020, 1080)  # 17:00–18:00


def test_a_missed_thing_goes_later_the_same_day() -> None:
    result = settled(at(week(STUDY), now="18:32"))
    assert moves(result) == [("Study", MON, 1020, MON, 1115)]
    [c] = result.changes
    assert c.reason == "Not done in time" and c.key == "block:Study-1:2027-01-04:1020"
    assert c.ops == [{"type": "block", "id": "Study-1", "day": "2027-01-04", "before": None, "after": {"start_min": 1115, "end_min": 1175}}]


@pytest.mark.parametrize("s", [
    at(week(STUDY), now="18:29"),  # half an hour of grace
    at(tick(week(STUDY), "Study-1", MON), now="19:00"),
    at(week(("meal", "Dinner", 1020, 1080), ("work", "Work", 540, 900), ("leisure", "Film", 1000, 1010)), now="21:00"),
    at(week(STUDY), now="19:00", since=datetime(2027, 1, 4, 18, 30)),  # missed before it was switched on
    at(week(STUDY), now="19:00", days_off=[DayOff(MON, MON, kind="sick")]),  # sick: the user's answer
    at(change(week(STUDY), Override("o", MON, "Study-1")), now="19:00"),  # left out by the user
])
def test_what_is_left_alone(s: Situation) -> None:
    assert replan(s) == Result()


def test_no_room_today_means_the_next_day_with_an_extra_block() -> None:
    result = settled(at(week(STUDY), now="22:30"))
    assert moves(result) == [("Study", MON, 1020, day(1), 420)]
    skip, extra = result.changes[0].ops
    assert skip["after"] == {"start_min": None, "end_min": None}
    assert (extra["type"], extra["before"]) == ("extra", None)
    assert extra["after"] == {
        "plan_id": "plan", "day": "2027-01-05", "kind": "study", "title": "Study", "start_min": 420, "end_min": 480,
        "source_block_id": "Study-1", "source_day": "2027-01-04",
    }


def test_missed_days_do_not_pile_up() -> None:
    s = at(week(STUDY), n=3, now="08:00", since=datetime(2026, 1, 1))
    result = settled(s)
    assert [m[:2] for m in moves(result)] == [("Study", day(2))]
    # Done after all: the older ones are still not brought back.
    done = after(s, result)
    [plan] = done.plans
    done = replace(done, plans=[replace(plan, overrides=tuple(replace(o, done=o.block_id is None) for o in plan.overrides))])
    assert replan(done).changes == []


def test_a_made_up_block_missed_again_moves_on_for_seven_days() -> None:
    def situation(source: date) -> Situation:
        extra = Override("x", MON, None, 500, 560, "study", "Study", "Study-1", source)
        return at(change(week(STUDY, days=(3,)), extra), now="12:00")

    result = settled(situation(day(-7)))
    assert moves(result) == [("Study", MON, 500, MON, 720)]
    assert result.changes[0].ops[0]["type"] == "extra"
    assert replan(situation(day(-8))) == Result()


BUSY = ("work", "Work", 420, 1240)


def test_takes_the_place_of_something_lower_which_then_moves() -> None:
    """Every evening is full: study takes the first lower thing's place, and that finds no room."""
    plan = week(BUSY, ("study", "Study", 1250, 1310), ("reading", "Book", 1315, 1375), days=(1, 2, 3, 4, 5, 6, 7))
    s = at(plan, n=0, now="08:00", since=datetime(2027, 1, 4))
    result = settled(replace(s, today=day(1), now=480))
    assert moves(result) == [("Study", MON, 1250, day(1), 1320), ("Book", day(1), 1315, None, None)]
    study, book = result.changes
    assert study.group == book.group
    assert study.reason == "Not done in time, took the place of Book" and book.reason == "Made room for Study"
    assert book.ops == [{"type": "block", "id": "Book-2", "day": "2027-01-05", "before": None, "after": {"start_min": None, "end_min": None}}]


def test_the_thing_that_gave_way_looks_for_free_time() -> None:
    plan = week(BUSY, ("study", "Study", 1250, 1310), ("reading", "Book", 1315, 1375), days=(1, 2))
    plan = tick(plan, "Book-1", MON)
    result = settled(at(plan, n=1, now="08:00", since=datetime(2027, 1, 4), events={d: [(420, 1380, "Trip")] for d in map(day, (2, 3, 4))}))
    assert moves(result) == [("Study", MON, 1250, day(5), 420)]  # free time first, even days later
    busy = {d: [(420, 1380, "Trip")] for d in map(day, (2, 3, 4, 5, 6))}
    gone = settled(at(plan, n=1, now="08:00", since=datetime(2027, 1, 4), events=busy))
    assert [m[0] for m in moves(gone)] == ["Study", "Book"] and gone.changes[1].to_day is None


def test_only_something_strictly_lower_gives_way() -> None:
    plan = week(BUSY, ("reading", "Book", 1250, 1310), ("study", "Study", 1315, 1375))
    s = at(plan, n=1, now="08:00", since=datetime(2027, 1, 4))
    plan = tick(plan, "Study-1", MON)
    result = settled(replace(s, plans=[plan]))
    assert result.changes == [] and [(u.title, u.day) for u in result.unplaced] == [("Book", MON)]
    turned = settled(replace(s, plans=[plan], ranking=("reading", "chores", "study", "activity", "leisure")))
    assert [m[0] for m in moves(turned)] == ["Book", "Study"]
    high = week(BUSY, ("reading", "Book", 1250, 1310), ("study", "Study", 1315, 1375), importance={"Book": "high"})
    assert [m[0] for m in moves(settled(replace(s, plans=[tick(high, "Study-1", MON)])))] == ["Book", "Study"]


def evening() -> Plan:
    return week(
        ("work", "Work", 540, 1020), ("commute", "Commute home", 1020, 1050), ("chores", "Chores", 1060, 1180),
        ("reading", "Book", 1190, 1220), days=(1,),
    )


def longer_work(plan: Plan, minutes: int) -> Plan:
    return change(plan, Override("w", MON, "Work-1", 540, 1020 + minutes), Override("c", MON, "Commute home-1", 1020 + minutes, 1050 + minutes))


def test_longer_work_pushes_the_evening_and_eats_free_time() -> None:
    call = task("Call", MON, planned_time="18:00")
    result = settled(at(longer_work(evening(), 30), now="16:00", tasks=[call]))
    assert moves(result) == [("Chores", MON, 1060, MON, 1090), ("Call", MON, 1080, MON, 1110), ("Book", MON, 1190, MON, 1220)]
    assert len({c.group for c in result.changes}) == 1
    assert [c.reason for c in result.changes] == ["Commute home takes its time", *["Moved along with the rest of the day"] * 2]
    assert result.changes[1].ops[0]["after"] == {"planned_date": "2027-01-04", "planned_time": "18:30:00"}
    assert replan(at(longer_work(evening(), -30), now="12:00")).changes == []  # shorter work only leaves more time


def test_much_longer_work_moves_things_to_another_day() -> None:
    result = settled(at(longer_work(evening(), 240), now="16:00"))
    # Home at 21:30: two hours of chores don't fit any more, the book does.
    assert moves(result) == [("Chores", MON, 1060, day(1), 420), ("Book", MON, 1190, MON, 1300)]


def test_a_new_event_pushes_what_it_covers() -> None:
    result = settled(at(week(STUDY), now="10:00", events={day(2): [(1040, 1100, "Dentist")]}))
    assert moves(result) == [("Study", day(2), 1020, day(2), 1110)]
    assert result.changes[0].reason == "Dentist takes its time"


def test_tasks_put_into_work_hours_stay() -> None:
    plan = week(("work", "Work", 540, 1020))
    assert replan(at(plan, now="08:00", tasks=[task("Call", MON, planned_time="11:00")])).changes == []


def test_missed_tasks_use_chores_time_first() -> None:
    plan = week(("chores", "Chores", 1140, 1200))
    result = settled(at(plan, now="12:00", tasks=[task("Call", MON, planned_time="10:00")]))
    assert moves(result) == [("Call", MON, 600, MON, 1140)]


def test_tasks_keep_their_deadline_and_pinned_ones_their_day() -> None:
    plan = week(("work", "Work", 420, 1380))
    due = task("Due", MON, planned_time="10:00", deadline=day(1))
    fixed = task("Fixed", MON, planned_time="10:00", fixed_day=True)
    result = settled(at(plan, now="12:00", tasks=[due, fixed]))
    assert result.changes == [] and [u.title for u in result.unplaced] == ["Due"]


def test_an_urgent_task_goes_before_the_whole_ranking() -> None:
    plan = week(("work", "Work", 420, 1300), ("chores", "Chores", 1310, 1375))
    plan = tick(plan, "Chores-1", MON)
    late = task("Late", MON, 60, planned_time="10:00", priority="high")
    tomorrow = task("Other", day(1), 60, planned_time="21:50")
    full = [replace(b, kind="study", title="Study") if b.kind == "chores" else b for b in plan.blocks]
    result = settled(at(replace(plan, blocks=tuple(full)), now="12:00", tasks=[late]))
    assert moves(result)[0] == ("Late", MON, 600, day(1), 1310)
    assert tomorrow.planned_date == day(1)


def test_chores_time_is_judged_by_its_tasks() -> None:
    plan = week(("chores", "Chores", 1020, 1080))
    assert [m[0] for m in moves(settled(at(plan, now="19:00")))] == ["Chores"]
    open_, done = task("A", MON, planned_time="17:00"), task("A", MON, status="done", completed_at="2027-01-04T17:00:00Z")
    assert [m[0] for m in moves(settled(at(plan, now="19:00", tasks=[open_])))] == ["A"]
    assert replan(at(plan, now="19:00", tasks=[done])).changes == []


def test_an_undone_change_is_not_repeated() -> None:
    s = at(week(STUDY), now="18:32")
    [c] = replan(s).changes
    assert replan(replace(s, past=[Past(c.key, c.kind, c.title, c.from_day, c.from_min)])) == Result()


def test_random_weeks_settle_at_once_without_overlaps() -> None:
    rng = random.Random(5)
    kinds = ["chores", "study", "activity", "reading", "leisure"]
    for _ in range(300):
        blocks, start = [], 430
        while start < 1300:
            length = rng.randrange(20, 200, 5)
            kind = rng.choice([*kinds, "work", "meal", "free"])
            if kind != "free" and start + length <= 1375:
                blocks.append((kind, f"{kind}{start}", start, start + length))
            start += length + rng.choice([5, 10, 30])
        plan = week(*blocks, days=tuple(rng.sample(range(1, 8), 5)))
        events = {day(n): [(a := rng.randrange(420, 1200, 15), a + rng.randrange(15, 180, 15), "E")] for n in rng.sample(range(8), 3)}
        tasks = [
            task(f"T{i}", day(rng.randrange(-3, 7)), rng.choice([15, 30, 90]), planned_time=time(rng.randrange(7, 22)), priority=rng.choice(["low", "normal", "high"]))
            for i in range(5)
        ]
        s = at(plan, now=f"{rng.randrange(7, 23)}:10", events=events, tasks=tasks, since=datetime(2026, 1, 1))
        result = settled(s)
        end = after(s, result)
        for c in result.changes:
            if c.to_day is None:
                continue
            assert day(0) <= c.to_day <= day(7) and (c.to_day > day(0) or c.to_min >= s.now), c
            if c.kind == "task":
                continue
            there = day_blocks(c.to_day, end.plans[0], [])
            [me] = [b for b in there if (b.title, b.start) == (c.title, c.to_min)]
            around = [(b.start, b.end) for b in there if b is not me]
            around += [(a, b) for a, b, _ in events.get(c.to_day, [])]
            assert all(me.end <= a or b <= me.start for a, b in around), (c, around)
