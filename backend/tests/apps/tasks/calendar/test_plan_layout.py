from itertools import pairwise

from app.apps.tasks.calendar.plan_layout import DAY, Item, Slot, WeekSpec, Work, free_gaps, layout_week

JANUARY = WeekSpec(
    sleep_start=23 * 60,
    sleep_end=7 * 60,
    work=(Work(days=(1, 2, 3), start=9 * 60, end=17 * 60, prep=45, commute=40),),
    items=(
        Item("Breakfast", "meal", 15, start=7 * 60),
        Item("Lunch", "meal", 30, start=13 * 60),
        Item("Dinner", "meal", 30, start=19 * 60),
        Item("Study", "study", 60, days=(1, 2, 3, 4, 5)),
        Item("Reading", "reading", 30),
        Item("Gym", "activity", 90, days=(4, 6)),
        Item("Get the week ready", "chores", 300, days=(7,)),
    ),
)


def day(slots: list[Slot], weekday: int) -> list[Slot]:
    return [s for s in slots if s.weekday == weekday]


def times(slots: list[Slot], weekday: int) -> dict[str, tuple[int, int]]:
    return {s.title: (s.start, s.end) for s in day(slots, weekday)}


def test_a_real_week_fits_without_overlaps_and_with_breaks() -> None:
    week = layout_week(JANUARY)
    assert week.conflicts == []
    for weekday in range(1, 8):
        slots = day(week.slots, weekday)
        assert all(a.end <= b.start for a, b in pairwise(slots))
        assert sum(s.end - s.start for s in slots) + sum(b - a for a, b in free_gaps((s.start, s.end) for s in slots)) == DAY
        for a, b in pairwise(slots):
            if "sleep" not in (a.kind, b.kind) and not (a.fixed and b.fixed):
                assert b.start - a.end >= 5, (a, b)
    assert len({(s.weekday, s.key) for s in week.slots}) == len(week.slots)


def test_getting_ready_and_the_way_lead_to_work_without_breaks() -> None:
    monday = times(layout_week(JANUARY).slots, 1)
    assert monday["Getting ready"] == (7 * 60 + 35, 8 * 60 + 20)
    assert monday["Commute"] == (8 * 60 + 20, 9 * 60)
    assert monday["Commute home"] == (17 * 60, 17 * 60 + 40)
    assert "Commute" not in times(layout_week(JANUARY).slots, 4)


def test_lunch_splits_work() -> None:
    work = [s for s in day(layout_week(JANUARY).slots, 1) if s.kind == "work"]
    assert [(s.start, s.end) for s in work] == [(540, 780), (810, 1020)]
    assert len({s.key for s in work}) == 2


def test_study_comes_after_work_and_reading_in_the_evening() -> None:
    monday = times(layout_week(JANUARY).slots, 1)
    assert monday["Study"] == (17 * 60 + 50, 18 * 60 + 50)
    assert monday["Reading"] == (22 * 60 + 30, 23 * 60)


def test_a_tight_gap_gets_a_shorter_break() -> None:
    # 07:00–08:10 between breakfast and the fixed class: an hour fits only with 5-minute breaks.
    spec = WeekSpec(9 * 60 + 10, 7 * 60, items=(Item("Class", "activity", 60, start=490), Item("Study", "study", 60)))
    assert times(layout_week(spec).slots, 1)["Study"] == (420, 480)
    tight = WeekSpec(550, 420, items=(Item("Class", "activity", 60, start=490), Item("Study", "study", 65)))
    assert times(layout_week(tight).slots, 1)["Study"] == (420, 485)


def test_what_does_not_fit_is_reported() -> None:
    spec = WeekSpec(
        23 * 60, 7 * 60,
        work=(Work((1,), 9 * 60, 17 * 60),),
        items=(
            Item("Dentist", "activity", 60, days=(1,), start=10 * 60),
            Item("Late show", "leisure", 60, days=(2,), start=23 * 60 + 30),
            Item("Trip", "leisure", 900, days=(1,)),
        ),
    )
    found = {c.title: c.reason for c in layout_week(spec).conflicts}
    assert found["Dentist"] == "Overlaps Work (09:00–17:00)"
    assert found["Late show"] == "Goes past midnight"
    assert found["Trip"] == "No room: the longest free time is 360 min"


def test_work_that_needs_getting_up_before_sleep_ends() -> None:
    spec = WeekSpec(23 * 60, 7 * 60, work=(Work((1,), 8 * 60, 16 * 60, prep=30, commute=45),))
    assert [(c.title, c.reason) for c in layout_week(spec).conflicts] == [("Getting ready", "Overlaps Sleep (00:00–07:00)")]


def test_going_to_bed_after_midnight() -> None:
    spec = WeekSpec(30, 8 * 60, items=(Item("Reading", "reading", 30), Item("Study", "study", 60)))
    monday = times(layout_week(spec).slots, 1)
    assert monday["Sleep"] == (30, 480)
    assert monday["Study"] == (480, 540)
    assert monday["Reading"] == (DAY - 30, DAY)


def test_the_same_thing_twice_a_day_keeps_separate_keys() -> None:
    spec = WeekSpec(1380, 420, items=(Item("Walk", "activity", 30), Item("Walk", "activity", 30)))
    assert sorted(s.key for s in day(layout_week(spec).slots, 1) if s.kind == "activity") == ["activity:walk", "activity:walk:2"]
