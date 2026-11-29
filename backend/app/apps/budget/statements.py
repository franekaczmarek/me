"""Reading bank statement CSVs (pure): text, table, header, and rows by a column mapping.

Banks differ in encoding (UTF-8 or cp1250), separator, preamble lines before the table, date and
amount formats, and footers. A `Mapping` (which column is what) is found once per bank (by Claude,
see `imports.py`) and remembered by the header's fingerprint; parsing itself is deterministic here.
"""

import csv
import hashlib
import io
import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.apps.budget.money import to_money

DATE_FORMATS = ("%Y-%m-%d", "%d-%m-%Y", "%d.%m.%Y", "%Y.%m.%d", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d")
MAX_ROWS = 5000


class Mapping(BaseModel):
    """Which column holds what (indexes into the header row's cells)."""

    header_row: int = Field(ge=0)
    date_column: int = Field(ge=0)
    date_format: Literal["%Y-%m-%d", "%d-%m-%Y", "%d.%m.%Y", "%Y.%m.%d", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d"]
    #: One signed amount column, or separate debit (money out) and credit (money in) columns.
    amount_column: int | None = None
    debit_column: int | None = None
    credit_column: int | None = None
    decimal_separator: Literal[",", "."]
    #: Joined into the description (e.g. title and details).
    description_columns: list[int] = Field(default_factory=list, max_length=6)
    payee_column: int | None = None
    #: A fee charged on top of the amount (taken off too).
    fee_column: int | None = None
    #: Rows whose status is one of `skip_statuses` (e.g. REVERTED, declined) are left out.
    status_column: int | None = None
    skip_statuses: list[str] = Field(default_factory=list, max_length=10)

    def columns(self) -> list[int]:
        found = [self.date_column, self.amount_column, self.debit_column, self.credit_column, self.payee_column,
                 self.fee_column, self.status_column, *self.description_columns]
        return [c for c in found if c is not None]


@dataclass(frozen=True)
class ParsedRow:
    #: Position in the file (0-based, data rows only).
    index: int
    date: date
    amount: Decimal
    description: str
    payee: str


def decode(data: bytes) -> str:
    """UTF-8 (with or without a BOM) when it is valid, else cp1250 (Polish banks' Windows exports)."""
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1250", errors="replace")


def read_table(text: str) -> list[list[str]]:
    """All rows of the file, split by its separator (the one that splits most lines the same way)."""
    lines = [line for line in text.splitlines() if line.strip()][:200]
    best, best_score = ";", -1
    for delimiter in (";", ",", "\t"):
        counts = [len(row) for row in csv.reader(lines, delimiter=delimiter)]
        wide = [c for c in counts if c >= 3]
        score = max((wide.count(c) for c in set(wide)), default=0)
        if score > best_score:
            best, best_score = delimiter, score
    rows = list(csv.reader(io.StringIO(text), delimiter=best))
    return [[cell.strip() for cell in row] for row in rows if any(cell.strip() for cell in row)][: MAX_ROWS + 100]


def clean_header(cells: list[str]) -> list[str]:
    cut = list(cells)
    while cut and not cut[-1]:
        cut.pop()
    return [re.sub(r"\s+", " ", c.lstrip("#").strip().lower()) for c in cut]


def fingerprint(cells: list[str]) -> str:
    """The same for a bank's header every time (case, '#', spacing and empty trailing cells ignored)."""
    return hashlib.sha256("|".join(clean_header(cells)).encode()).hexdigest()[:32]


def find_header(rows: list[list[str]], known: set[str]) -> tuple[int, str] | None:
    """The row whose fingerprint is a known bank header, with that fingerprint."""
    for i, row in enumerate(rows[:60]):
        if (print_ := fingerprint(row)) in known:
            return i, print_
    return None


def parse_amount(text: str, decimal_separator: str) -> Decimal | None:
    """"-1 234,50 PLN", "+8450.00", "1,234.50" → Decimal; None when empty or not an amount."""
    value = re.sub(r"[^\d,.+\-]", "", text.replace("−", "-"))
    if not re.search(r"\d", value):
        return None
    thousands = "." if decimal_separator == "," else ","
    value = value.replace(thousands, "").replace(decimal_separator, ".").lstrip("+")
    try:
        return to_money(value)
    except ValueError:
        return None


def parse_date(text: str, date_format: str) -> date | None:
    """A date, also when a time follows it ("2026-03-02 10:23:45")."""
    value = text.strip().split(" ")[0].split("T")[0]
    try:
        return datetime.strptime(value, date_format).date()
    except ValueError:
        return None


def cell(row: list[str], column: int | None) -> str:
    return row[column] if column is not None and column < len(row) else ""


def apply_mapping(rows: list[list[str]], mapping: Mapping) -> tuple[list[ParsedRow], int]:
    """Data rows after the header. Rows without a date or an amount (blank lines, footers, pending
    card blocks) and those with a skipped status are left out; returns (rows, how many were left out)."""
    parsed: list[ParsedRow] = []
    skipped = 0
    skip = {s.strip().lower() for s in mapping.skip_statuses}
    for row in rows[mapping.header_row + 1 :]:
        day = parse_date(cell(row, mapping.date_column), mapping.date_format)
        if mapping.amount_column is not None:
            amount = parse_amount(cell(row, mapping.amount_column), mapping.decimal_separator)
        else:
            debit = parse_amount(cell(row, mapping.debit_column), mapping.decimal_separator)
            credit = parse_amount(cell(row, mapping.credit_column), mapping.decimal_separator)
            amount = None if debit is None and credit is None else (credit or Decimal(0)) - abs(debit or Decimal(0))
        status_text = cell(row, mapping.status_column).strip().lower()
        if day is None or amount is None or amount == 0 or (skip and status_text in skip):
            skipped += 1
            continue
        fee = parse_amount(cell(row, mapping.fee_column), mapping.decimal_separator) if mapping.fee_column is not None else None
        if fee:
            amount -= abs(fee)
        description = " · ".join(
            re.sub(r"\s+", " ", cell(row, c)).strip() for c in mapping.description_columns if cell(row, c).strip()
        )
        payee = re.sub(r"\s+", " ", cell(row, mapping.payee_column)).strip()
        parsed.append(ParsedRow(len(parsed), day, amount, description[:500], payee[:200]))
        if len(parsed) >= MAX_ROWS:
            break
    return parsed, skipped


def usable(rows: list[list[str]], mapping: Mapping) -> bool:
    """A mapping is trusted when its columns exist and it reads at least half of the rows after the header."""
    if mapping.header_row >= len(rows):
        return False
    width = max((len(r) for r in rows[mapping.header_row :]), default=0)
    if any(c >= width for c in mapping.columns()):
        return False
    if mapping.amount_column is None and (mapping.debit_column is None or mapping.credit_column is None):
        return False
    parsed, skipped = apply_mapping(rows, mapping)
    return len(parsed) >= 1 and len(parsed) >= skipped


def normalize(text: str) -> str:
    return re.sub(r"[^0-9a-ząćęłńóśźż]+", " ", text.lower()).strip()


def dedupe_hashes(rows: list[ParsedRow]) -> list[str]:
    """One stable key per row: date, amount and description, plus a counter for identical rows in the
    same file (two coffees the same day are two transactions)."""
    seen: dict[str, int] = {}
    keys = []
    for r in rows:
        key = f"{r.date}|{r.amount}|{normalize(r.description)}|{normalize(r.payee)}"
        seen[key] = seen.get(key, 0) + 1
        keys.append(hashlib.sha256(f"{key}#{seen[key]}".encode()).hexdigest()[:40])
    return keys
