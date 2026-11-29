"""Who owes whom in a shared budget (pure).

For every transaction someone paid personally (`paid_by`), the payer is owed the others' shares of
spending, and owes them their shares of income they received. Settlements even things out.
Net > 0: the others owe this person; < 0: they owe the others.
"""

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Literal

ShareMode = Literal["equal", "payer", "custom"]
CENT = Decimal("0.01")


@dataclass(frozen=True)
class Move:
    amount: Decimal  # signed: spending < 0
    paid_by: str
    mode: ShareMode = "equal"
    shares: dict[str, Decimal] = field(default_factory=dict)  # custom: user → signed share


@dataclass(frozen=True)
class Settlement:
    from_user: str
    to_user: str
    amount: Decimal


def shares_of(move: Move, members: list[str]) -> dict[str, Decimal]:
    """Each person's part of a transaction, same sign as it. Equal splits are exact to the cent:
    the cents that don't divide go to the payer."""
    if move.mode == "payer" or not members:
        return {move.paid_by: move.amount}
    if move.mode == "custom":
        return dict(move.shares)
    sign = -1 if move.amount < 0 else 1
    cents = int(abs(move.amount) / CENT)
    base, rest = divmod(cents, len(members))
    result = {m: Decimal(base) * CENT * sign for m in members}
    keeper = move.paid_by if move.paid_by in result else sorted(members)[0]
    result[keeper] += Decimal(rest) * CENT * sign
    return result


def balances(moves: list[Move], settlements: list[Settlement], members: list[str]) -> dict[str, Decimal]:
    net: dict[str, Decimal] = {m: Decimal("0.00") for m in members}
    for move in moves:
        net[move.paid_by] = net.get(move.paid_by, Decimal("0.00")) - move.amount
        for person, share in shares_of(move, members).items():
            net[person] = net.get(person, Decimal("0.00")) + share
    for s in settlements:
        net[s.from_user] = net.get(s.from_user, Decimal("0.00")) + s.amount
        net[s.to_user] = net.get(s.to_user, Decimal("0.00")) - s.amount
    return net


def simplify(net: dict[str, Decimal]) -> list[Settlement]:
    """The fewest payments that even everyone out: the biggest debtor pays the biggest creditor."""
    owe = sorted(((-v, k) for k, v in net.items() if v < 0), reverse=True)
    owed = sorted(((v, k) for k, v in net.items() if v > 0), reverse=True)
    payments: list[Settlement] = []
    i = j = 0
    debts, credits = [list(x) for x in owe], [list(x) for x in owed]
    while i < len(debts) and j < len(credits):
        amount = min(debts[i][0], credits[j][0])
        if amount > 0:
            payments.append(Settlement(debts[i][1], credits[j][1], amount))
        debts[i][0] -= amount
        credits[j][0] -= amount
        if debts[i][0] == 0:
            i += 1
        if credits[j][0] == 0:
            j += 1
    return payments
