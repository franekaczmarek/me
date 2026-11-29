"""Who owes whom in a shared budget (pure).

Money in a shared budget moves three ways:
- someone pays personally (from their own account, or "Paid by" them): they are owed the others'
  shares of the spending (and owe them their shares of income they received);
- someone deposits into a joint account (or withdraws from it): that counts as money they put in;
- the joint account pays (nobody personally): only the shares count, the pot paid.
Settlements (paybacks) even things out. Per person: net = put in − their shares. Nets add up to what
is still in the joint accounts; someone with a negative net is behind and owes the others.
"""

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Literal

from app.apps.budget.money import to_money

ShareMode = Literal["equal", "payer", "custom"]
CENT = Decimal("0.01")
ZERO = Decimal("0.00")


@dataclass(frozen=True)
class Move:
    """Spending (< 0) or income (> 0) shared among the members. payer None = the joint account."""

    amount: Decimal
    payer: str | None
    mode: ShareMode = "equal"
    shares: dict[str, Decimal] = field(default_factory=dict)  # custom: user → signed share


@dataclass(frozen=True)
class Deposit:
    """Money a member put into a joint account (negative = took out)."""

    user: str
    amount: Decimal


@dataclass(frozen=True)
class Settlement:
    from_user: str
    to_user: str
    amount: Decimal


@dataclass
class Standing:
    deposited: Decimal = ZERO  # into joint accounts, net of withdrawals
    paid: Decimal = ZERO  # personally, for shared spending (minus shared income they received)
    share: Decimal = ZERO  # their part of the spending (minus their part of income)
    settled: Decimal = ZERO  # paybacks given minus received

    @property
    def net(self) -> Decimal:
        return self.deposited + self.paid - self.share + self.settled


def shares_of(move: Move, members: list[str]) -> dict[str, Decimal]:
    """Each person's part, same sign as the move. Equal splits are exact to the cent: the cents that
    don't divide go to the payer (or, for the joint account, to the first member)."""
    if move.mode == "payer" and move.payer is not None:
        return {move.payer: move.amount}
    if move.mode == "custom" and move.shares:
        return dict(move.shares)
    if not members:
        return {move.payer: move.amount} if move.payer else {}
    sign = -1 if move.amount < 0 else 1
    cents = int(abs(move.amount) / CENT)
    base, rest = divmod(cents, len(members))
    result = {m: Decimal(base) * CENT * sign for m in members}
    keeper = move.payer if move.payer in result else sorted(members)[0]
    result[keeper] += Decimal(rest) * CENT * sign
    return result


def standings(
    moves: list[Move], deposits: list[Deposit], settlements: list[Settlement], members: list[str]
) -> dict[str, Standing]:
    result: dict[str, Standing] = {m: Standing() for m in members}

    def of(user: str) -> Standing:
        return result.setdefault(user, Standing())

    for move in moves:
        if move.payer is not None:
            of(move.payer).paid += -move.amount
        for person, part in shares_of(move, members).items():
            of(person).share += -part
    for d in deposits:
        of(d.user).deposited += d.amount
    for s in settlements:
        of(s.from_user).settled += s.amount
        of(s.to_user).settled -= s.amount
    return result


def balances(
    moves: list[Move], settlements: list[Settlement], members: list[str], deposits: list[Deposit] | None = None
) -> dict[str, Decimal]:
    return {user: s.net for user, s in standings(moves, deposits or [], settlements, members).items()}


def simplify(net: dict[str, Decimal]) -> list[Settlement]:
    """The fewest payments from those behind to those ahead (the biggest first). Money still in the
    joint accounts belongs to those ahead and needs no payment."""
    debts = [[-v, k] for v, k in sorted(((v, k) for k, v in net.items() if v < 0))]
    credits = [[v, k] for v, k in sorted(((v, k) for k, v in net.items() if v > 0), reverse=True)]
    payments: list[Settlement] = []
    i = j = 0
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


def from_transactions(rows: list[dict[str, Any]], owners: dict[str, str | None]) -> tuple[list[Move], list[Deposit]]:
    """Moves and deposits from a shared budget's actual transactions.

    `owners` maps account id → its owner (None = joint). A transaction's payer is "Paid by", else the
    owner of its account. A positive amount on a joint account with a payer is that person's deposit;
    a transfer between someone's own account and a joint one is a deposit (or withdrawal); other
    transfers move nothing between people.
    """
    moves: list[Move] = []
    deposits: list[Deposit] = []
    transfers: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        if r.get("transfer_id"):
            transfers.setdefault(r["transfer_id"], []).append(r)
            continue
        amount = to_money(r["amount"])
        joint = owners.get(r["account_id"]) is None
        payer = r.get("paid_by") or owners.get(r["account_id"])
        payer = str(payer) if payer else None
        if joint and amount > 0 and payer:
            deposits.append(Deposit(payer, amount))
        else:
            shares = {str(s["user_id"]): to_money(s["amount"]) for s in r.get("shares") or []}
            moves.append(Move(amount, payer, r.get("share_mode") or "equal", shares))
    for sides in transfers.values():
        if len(sides) != 2:
            continue
        out, into = sorted(sides, key=lambda s: to_money(s["amount"]))
        giver, taker = owners.get(out["account_id"]), owners.get(into["account_id"])
        amount = to_money(into["amount"])
        if giver and taker is None:
            deposits.append(Deposit(str(giver), amount))
        elif giver is None and taker:
            deposits.append(Deposit(str(taker), -amount))
    return moves, deposits
