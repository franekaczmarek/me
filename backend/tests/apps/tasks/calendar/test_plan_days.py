from datetime import date, time

from app.apps.tasks.calendar.capacity import DEFAULT_SCHEDULE, DayOff, PlannedDay, day_time
from app.apps.tasks.calendar.events import EventSpan, busy_intervals
from app.apps.tasks.calendar.plan_days import Block, Override, Plan, balance, day_blocks, plan_on, planned_day, skipped_blocks

MON, TUE = date(2027, 1, 4), date(2027, 1, 5)
BLOCKS = (
    Block("s1", 1, "sleep", "Sleep", 0, 420),
    Block("p", 1, "prep", "Getting ready", 450, 500),
    Block("c", 1, "commute", "Commute", 500, 540),
    Block("w", 1, "work", "Work", 540, 1020),
    Block("t", 1, "study", "Study", 1030, 1090),
    Block("h", 1, "chores", "Chores", 1100, 1220),
    Block("s2", 1, "sleep", "Sleep", 1380, 1440),
)


def plan(*overrides: Override, ends: date | None = None) -> Plan:
    return Plan("plan", MON, ends, BLOCKS, overrides)


def titles(day: date, p: Plan, off: list[DayOff] | None = None) -> list[str]:
    return [b.title for b in day_blocks(day, p, off or [])]


def test_a_plan_holds_in_its_period() -> None:
    january = plan(ends=date(2027, 1, 31))
    assert plan_on(MON, [january]) is january
    assert plan_on(date(2027, 1, 3), [january]) is None
    assert plan_on(date(2027, 2, 1), [january]) is None
    assert plan_on(date(2030, 1, 1), [plan()]) is not None


def test_work_goes_away_on_a_day_off_and_comes_back() -> None:
    off = [DayOff(MON, MON, kind="unpaid")]
    assert titles(MON, plan(), off) == ["Sleep", "Study", "Chores", "Sleep"]
    assert "Work" in titles(MON, plan())
    assert titles(TUE, plan()) == []


def test_one_day_can_differ() -> None:
    changed = plan(
        Override("o1", MON, "w", 540, 1050),
        Override("o2", MON, "t"),
        Override("o3", MON, None, 1300, 1330, "leisure", "Film"),
        Override("o4", date(2027, 1, 11), "h"),
    )
    found = {b.title: b for b in day_blocks(MON, changed, [])}
    assert (found["Work"].end, found["Work"].override_id) == (1050, "o1")
    assert "Study" not in found and found["Film"].block_id is None and "Chores" in found
    assert [b.title for b in skipped_blocks(MON, changed)] == ["Study"] and skipped_blocks(TUE, changed) == []
    assert "Chores" not in titles(date(2027, 1, 11), changed) and "Study" in titles(date(2027, 1, 11), changed)


def test_the_parts_of_a_day_add_up() -> None:
    events = [(1200, 1260), (600, 660)]  # 40 min after the chores; the other one is during work
    b = balance(day_blocks(MON, plan(), []), events)
    assert (b.minutes["sleep"], b.minutes["work"], b.event_min) == (480, 480, 40)
    assert b.break_min == 20
    assert b.gaps == ((420, 450), (1260, 1380)) and b.free_min == 150
    assert sum(b.minutes.values()) + b.event_min + b.break_min + b.free_min == 1440


def test_task_time_comes_from_the_chores_blocks() -> None:
    event = EventSpan(MON, MON, time(18), time(19))  # 1080–1140: 40 min of the chores
    planned = planned_day(MON, [plan()], [])
    assert planned == PlannedDay(True, ((1100, 1220),))
    found = day_time(MON, DEFAULT_SCHEDULE, [], [event, event], planned)
    assert (found.is_work_day, found.capacity_min, found.event_min) == (True, 120, 40)

    off = [DayOff(MON, MON)]
    found = day_time(MON, DEFAULT_SCHEDULE, off, [], planned_day(MON, [plan()], off))
    assert (found.is_work_day, found.capacity_min) == (False, 120)
    sick = [DayOff(MON, MON, kind="sick")]
    assert day_time(MON, DEFAULT_SCHEDULE, sick, [event], planned_day(MON, [plan()], sick)).capacity_min == 0


def test_without_a_plan_the_work_schedule_counts() -> None:
    assert planned_day(MON, [], []) is None
    assert day_time(MON, DEFAULT_SCHEDULE, [], [], None).capacity_min == 180


def test_events_over_midnight_are_cut_to_the_day() -> None:
    party = EventSpan(MON, TUE, time(22), time(2))
    assert busy_intervals([party], MON) == [(1320, 1440)]
    assert busy_intervals([party], TUE) == [(0, 120)]
    assert busy_intervals([EventSpan(MON, MON)], MON) == []
