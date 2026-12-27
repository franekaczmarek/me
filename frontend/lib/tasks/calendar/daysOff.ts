// Days off of every kind (leave, sickness, unpaid leave): names, icons, and which one a day has.
import type { AbsenceKind, DayOff } from "./api";

export const KIND_OPTIONS: { value: AbsenceKind; label: string }[] = [
  { value: "day_off", label: "Paid day off" },
  { value: "sick", label: "Sick leave" },
  { value: "unpaid", label: "Unpaid leave" },
];
const NAME: Record<AbsenceKind, string> = { day_off: "Day off", sick: "Sick", unpaid: "Unpaid leave" };
const ORDER: AbsenceKind[] = ["sick", "unpaid", "day_off"];

export const dayOffName = (off: { kind: AbsenceKind; label: string }) => off.label || NAME[off.kind];
export const dayOffIcon = (off: { kind: AbsenceKind }) => (off.kind === "sick" ? "🤒" : "🌴");

/** The day off covering `day`; sick leave wins over the other kinds, as on the server. */
export const dayOffOn = (daysOff: DayOff[], day: string): DayOff | undefined =>
  daysOff
    .filter((d) => d.start_date <= day && d.end_date >= day)
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))[0];
