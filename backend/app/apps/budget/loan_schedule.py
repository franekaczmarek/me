"""Loan repayment schedules (pure): equal (annuity) or decreasing installments, rate changes, overpayments.

Interest for each month is balance × annual rate / 12, rounded to the grosz; installments are paid on
`payment_day` of each month from the first payment. A rate change applies to installments due on or
after its date and recalculates the installment for the remaining term. An overpayment lowers the
balance before the next installment due after its date, and either shortens the term (the installment
stays) or lowers the installment (the term stays). The last installment pays off whatever is left.
"""

import math
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

Kind = Literal["annuity", "decreasing"]
Effect = Literal["shorten", "lower"]
CENT = Decimal("0.01")
MAX_MONTHS = 1200


def cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def due_date(first: date, k: int, day: int) -> date:
    """The k-th installment's date (k = 0 is the first payment); `day` is 1-28."""
    months = first.year * 12 + first.month - 1 + k
    return date(months // 12, months % 12 + 1, day)


@dataclass(frozen=True)
class Terms:
    principal: Decimal
    #: Annual interest rate in percent (e.g. Decimal("7.25")).
    rate: Decimal
    first_payment: date
    months: int
    kind: Kind = "annuity"

    @property
    def payment_day(self) -> int:
        return self.first_payment.day


@dataclass(frozen=True)
class RateChange:
    from_date: date
    rate: Decimal


@dataclass(frozen=True)
class Overpayment:
    date: date
    amount: Decimal
    effect: Effect = "shorten"


@dataclass(frozen=True)
class Installment:
    number: int
    date: date
    principal: Decimal
    interest: Decimal
    #: Balance left after this installment.
    balance: Decimal
    rate: Decimal

    @property
    def amount(self) -> Decimal:
        return self.principal + self.interest


@dataclass
class Schedule:
    installments: list[Installment] = field(default_factory=list)
    #: Overpayments as applied (an amount larger than the balance is cut to it).
    overpaid: list[Overpayment] = field(default_factory=list)

    @property
    def total_interest(self) -> Decimal:
        return sum((i.interest for i in self.installments), Decimal(0))

    @property
    def end_date(self) -> date | None:
        return self.installments[-1].date if self.installments else None


def annuity(balance: Decimal, monthly: Decimal, n: int) -> Decimal:
    if monthly == 0:
        return cents(balance / n)
    return cents(balance * monthly / (1 - (1 + monthly) ** -n))


def months_left(balance: Decimal, monthly: Decimal, installment: Decimal, principal_part: Decimal, kind: Kind) -> int:
    """How many installments pay off `balance` keeping the current installment (or principal part)."""
    if kind == "decreasing":
        return max(1, math.ceil(balance / principal_part)) if principal_part > 0 else MAX_MONTHS
    if monthly == 0:
        return max(1, math.ceil(balance / installment))
    interest = balance * monthly
    if installment <= interest:
        return MAX_MONTHS
    n = -math.log(float(1 - interest / installment)) / math.log(float(1 + monthly))
    return max(1, math.ceil(n - 1e-9))


def build(terms: Terms, rates: list[RateChange] = (), overpayments: list[Overpayment] = ()) -> Schedule:  # type: ignore[assignment]
    changes = sorted(rates, key=lambda c: c.from_date)
    pending = sorted(overpayments, key=lambda o: o.date)
    schedule = Schedule()
    balance = cents(terms.principal)
    last_k = terms.months - 1  # index of the last installment
    installment = principal_part = Decimal(0)
    current_rate: Decimal | None = None
    recalc = True
    k = 0
    while balance > 0 and k < MAX_MONTHS:
        day = due_date(terms.first_payment, k, terms.payment_day)
        rate = next((c.rate for c in reversed(changes) if c.from_date <= day), terms.rate)
        monthly = rate / 100 / 12
        while pending and pending[0].date < day and balance > 0:
            op = pending.pop(0)
            if op.effect == "shorten" and (recalc or rate != current_rate):
                # The installment to keep: the one due now, before the overpayment.
                n = max(1, last_k - k + 1)
                installment, principal_part = annuity(balance, monthly, n), cents(balance / n)
                current_rate, recalc = rate, False
            paid = min(cents(op.amount), balance)
            balance -= paid
            schedule.overpaid.append(Overpayment(op.date, paid, op.effect))
            if balance == 0:
                break
            if op.effect == "lower":
                recalc = True
            else:
                last_k = k + months_left(balance, monthly, installment, principal_part, terms.kind) - 1
        if balance == 0:
            break
        if rate != current_rate:
            current_rate, recalc = rate, True
        if recalc:
            n = max(1, last_k - k + 1)
            installment = annuity(balance, monthly, n)
            principal_part = cents(balance / n)
            recalc = False
        interest = cents(balance * monthly)
        principal = installment - interest if terms.kind == "annuity" else principal_part
        principal = max(principal, Decimal(0))
        if k >= last_k or principal >= balance:
            principal = balance
        balance -= principal
        schedule.installments.append(Installment(k + 1, day, principal, interest, balance, rate))
        k += 1
    return schedule


@dataclass(frozen=True)
class Summary:
    balance: Decimal
    paid_installments: int
    interest_paid: Decimal
    interest_left: Decimal
    next: Installment | None
    end_date: date | None
    #: Interest the overpayments saved, compared with the same loan without them.
    saved: Decimal


def summarize(terms: Terms, rates: list[RateChange], overpayments: list[Overpayment], today: date) -> tuple[Schedule, Summary]:
    schedule = build(terms, rates, overpayments)
    baseline = build(terms, rates, []) if overpayments else schedule
    past = [i for i in schedule.installments if i.date <= today]
    balance = cents(terms.principal) - sum((i.principal for i in past), Decimal(0)) - sum(
        (o.amount for o in schedule.overpaid if o.date <= today), Decimal(0)
    )
    interest_paid = sum((i.interest for i in past), Decimal(0))
    upcoming = [i for i in schedule.installments if i.date > today]
    return schedule, Summary(
        balance=max(balance, Decimal(0)),
        paid_installments=len(past),
        interest_paid=interest_paid,
        interest_left=schedule.total_interest - interest_paid,
        next=upcoming[0] if upcoming else None,
        end_date=schedule.end_date,
        saved=baseline.total_interest - schedule.total_interest,
    )
