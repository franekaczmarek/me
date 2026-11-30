"""Request/response models for the budget API."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.apps.budget.money import Money

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Color = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^#[0-9a-fA-F]{6}$")]
Currency = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z]{3}$")]
AccountKind = Literal["checking", "savings", "cash", "card", "other"]
CategoryKind = Literal["expense", "income"]
Status = Literal["actual", "planned"]

LEDGER_COLUMNS = "id,name,currency,household_id,owner_id"
ACCOUNT_COLUMNS = "id,ledger_id,name,kind,currency,opening_balance,owner_id,archived,position"
CATEGORY_COLUMNS = "id,ledger_id,parent_id,name,kind,color,archived,position"
SPLIT_COLUMNS = "id,category_id,amount,note,position"
TRANSACTION_COLUMNS = (
    "id,ledger_id,account_id,date,amount,description,payee,category_id,paid_by,status,notes,transfer_id,investment_id,"
    f"created_by,created_at,share_mode,splits:budget_transaction_splits({SPLIT_COLUMNS}),"
    "shares:budget_transaction_shares(user_id,amount)"
)


def row(model: BaseModel, **extra: Any) -> dict[str, Any]:
    """JSON-ready database row (money as strings, dates as ISO text)."""
    return {**model.model_dump(mode="json"), **extra}


# --- budgets -------------------------------------------------------------------------------------


class Ledger(BaseModel):
    id: UUID
    name: str
    currency: str
    household_id: UUID | None
    owner_id: UUID
    #: Shared with the household (else private).
    shared: bool = False

    @model_validator(mode="after")
    def _shared(self) -> Self:
        self.shared = self.household_id is not None
        return self


class LedgerIn(BaseModel):
    name: Name = "Our budget"


class LedgerUpdate(BaseModel):
    name: Name


# --- accounts ------------------------------------------------------------------------------------


class AccountIn(BaseModel):
    name: Name
    kind: AccountKind = "checking"
    currency: Currency = "PLN"
    opening_balance: Money = Decimal("0.00")
    #: Whose account (shared budgets); null = joint.
    owner_id: UUID | None = None
    archived: bool = False
    position: Annotated[int, Field(ge=0)] = 0


class AccountUpdate(BaseModel):
    name: Name | None = None
    kind: AccountKind | None = None
    currency: Currency | None = None
    opening_balance: Money | None = None
    owner_id: UUID | None = None
    archived: bool | None = None
    position: Annotated[int, Field(ge=0)] | None = None

    @model_validator(mode="after")
    def _no_nulls(self) -> Self:
        for name in ("name", "kind", "currency", "opening_balance", "archived", "position"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class Account(BaseModel):
    id: UUID
    ledger_id: UUID
    name: str
    kind: AccountKind
    currency: str
    opening_balance: Money
    owner_id: UUID | None
    archived: bool
    position: int
    #: Opening balance + actual transactions.
    balance: Money


# --- categories ----------------------------------------------------------------------------------


class CategoryIn(BaseModel):
    name: Name
    kind: CategoryKind = "expense"
    color: Color = "#56a8f5"
    #: A top-level category of the same kind (two levels only).
    parent_id: UUID | None = None
    position: Annotated[int, Field(ge=0)] = 0


class CategoryUpdate(BaseModel):
    name: Name | None = None
    color: Color | None = None
    archived: bool | None = None
    position: Annotated[int, Field(ge=0)] | None = None

    @model_validator(mode="after")
    def _no_nulls(self) -> Self:
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class Category(BaseModel):
    id: UUID
    ledger_id: UUID
    parent_id: UUID | None
    name: str
    kind: CategoryKind
    color: str
    archived: bool
    position: int


# --- transactions --------------------------------------------------------------------------------


class SplitIn(BaseModel):
    category_id: UUID | None = None
    amount: Money
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""


class Split(SplitIn):
    id: UUID
    position: int


ShareMode = Literal["equal", "payer", "custom"]


class ShareIn(BaseModel):
    user_id: UUID
    #: Same sign as the transaction.
    amount: Money


class TransactionIn(BaseModel):
    """A whole transaction. Negative amount = money out. With splits, category_id stays empty."""

    account_id: UUID
    date: date
    amount: Money
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    payee: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    category_id: UUID | None = None
    paid_by: UUID | None = None
    status: Status = "actual"
    notes: Annotated[str, StringConstraints(max_length=2000)] = ""
    splits: Annotated[list[SplitIn], Field(max_length=30)] = []
    #: Shared budgets: split equally among the members, the payer's alone, or `shares`.
    share_mode: ShareMode = "equal"
    shares: Annotated[list[ShareIn], Field(max_length=20)] = []

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if self.amount == 0:
            raise ValueError("The amount can't be zero")
        if self.share_mode == "custom":
            if not self.shares:
                raise ValueError("Say how much is whose")
            if len({s.user_id for s in self.shares}) != len(self.shares):
                raise ValueError("One share per person")
            if any(s.amount != 0 and (s.amount > 0) != (self.amount > 0) for s in self.shares):
                raise ValueError("Every share must go the same way as the whole amount")
            if sum(s.amount for s in self.shares) != self.amount:
                raise ValueError("The shares must add up to the amount")
        elif self.shares:
            raise ValueError("Shares are only for a custom split")
        if self.splits:
            if len(self.splits) < 2:
                raise ValueError("A split needs at least two parts")
            if self.category_id is not None:
                raise ValueError("A split transaction has its categories on the parts")
            if any(s.amount == 0 or (s.amount > 0) != (self.amount > 0) for s in self.splits):
                raise ValueError("Every part must go the same way as the whole amount")
            if sum(s.amount for s in self.splits) != self.amount:
                raise ValueError("The parts must add up to the amount")
        return self

    def db_row(self, ledger_id: UUID | str) -> dict[str, Any]:
        """The transaction's own columns (splits are stored separately)."""
        return {k: v for k, v in row(self, ledger_id=str(ledger_id)).items() if k not in ("splits", "shares")}


class Transaction(BaseModel):
    id: UUID
    ledger_id: UUID
    account_id: UUID
    date: date
    amount: Money
    description: str
    payee: str
    category_id: UUID | None
    paid_by: UUID | None
    status: Status
    notes: str
    transfer_id: UUID | None
    #: Money moved to or from this investment (a one-sided transfer, changed under Investments).
    investment_id: UUID | None = None
    created_by: UUID | None
    created_at: datetime
    splits: list[Split] = []
    share_mode: ShareMode = "equal"
    shares: list[ShareIn] = []


class TransactionPage(BaseModel):
    items: list[Transaction]
    #: Pass as `before` for the next (older) page; null at the end.
    next: str | None


class TransferIn(BaseModel):
    from_account_id: UUID
    to_account_id: UUID
    date: date
    #: Positive: what leaves the first account and arrives in the second.
    amount: Money
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    status: Status = "actual"

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if self.amount <= 0:
            raise ValueError("A transfer amount must be positive")
        if self.from_account_id == self.to_account_id:
            raise ValueError("Choose two different accounts")
        return self


class Transfer(BaseModel):
    transfer_id: UUID
    outgoing: Transaction
    incoming: Transaction
