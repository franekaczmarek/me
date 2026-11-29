from datetime import date
from decimal import Decimal as D
from pathlib import Path

import pytest

from app.apps.budget.statements import (
    Mapping, apply_mapping, decode, dedupe_hashes, find_header, fingerprint, parse_amount, parse_date, read_table, usable,
)

FILES = Path(__file__).parent / "statements"

# What Claude should answer for each bank's layout (see test_imports for the real call).
MAPPINGS = {
    "mbank": Mapping(header_row=8, date_column=0, date_format="%Y-%m-%d", amount_column=4, decimal_separator=",",
                     description_columns=[1]),
    "pko": Mapping(header_row=0, date_column=0, date_format="%Y-%m-%d", amount_column=3, decimal_separator=".",
                   description_columns=[2, 6, 7, 8]),
    "ing": Mapping(header_row=5, date_column=0, date_format="%Y-%m-%d", amount_column=8, decimal_separator=",",
                   description_columns=[3], payee_column=2),
    "revolut": Mapping(header_row=0, date_column=2, date_format="%Y-%m-%d", amount_column=5, decimal_separator=".",
                       description_columns=[4], fee_column=6, status_column=8, skip_statuses=["REVERTED", "DECLINED"]),
}


def rows_of(bank: str) -> list[list[str]]:
    return read_table(decode((FILES / f"{bank}.csv").read_bytes()))


def test_mbank_cp1250_with_preamble_spaces_and_currency_in_amounts() -> None:
    parsed, skipped = apply_mapping(rows_of("mbank"), MAPPINGS["mbank"])
    assert [(r.date, r.amount) for r in parsed] == [
        (date(2026, 3, 2), D("-54.20")), (date(2026, 3, 3), D("-250.00")), (date(2026, 3, 5), D("8450.00")),
        (date(2026, 3, 5), D("-1000.00")), (date(2026, 3, 7), D("-12.49")), (date(2026, 3, 7), D("-12.49")),
    ]
    assert parsed[0].description == "BIEDRONKA 1234 KRAKÓW ZAKUP PRZY UŻYCIU KARTY"  # Polish letters, spaces tidied
    assert skipped == 1  # the closing-balance footer


def test_pko_signed_amounts_and_several_description_columns() -> None:
    parsed, _ = apply_mapping(rows_of("pko"), MAPPINGS["pko"])
    assert [r.amount for r in parsed] == [D("-54.20"), D("-2500.00"), D("8450.00"), D("-89.99")]
    assert "Nazwa odbiorcy: ANNA NOWAK WYNAJEM" in parsed[1].description


def test_ing_skips_card_blocks_and_footers_and_reads_the_payee() -> None:
    parsed, skipped = apply_mapping(rows_of("ing"), MAPPINGS["ing"])
    assert [(r.payee, r.amount) for r in parsed] == [
        ("LIDL KRAKOW UL. KRAKOW PL", D("-54.20")), ("ACME SP. Z O.O. UL. PROSTA 1 00-001 WARSZAWA", D("8450.00")),
        ("PGNIG OBRÓT DETALICZNY", D("-187.34")),
    ]
    assert skipped == 2  # the pending "Blokada" row and the footer


def test_revolut_fees_reverted_rows_and_timestamps() -> None:
    parsed, skipped = apply_mapping(rows_of("revolut"), MAPPINGS["revolut"])
    assert [(r.description, r.amount) for r in parsed] == [
        ("Biedronka", D("-54.20")), ("Top-up by *1234", D("500.00")), ("Exchanged to EUR", D("-432.15")),
        ("Pizzeria Roma, Kraków", D("-89.00")),
    ]
    assert skipped == 1


@pytest.mark.parametrize("bank", list(MAPPINGS))
def test_every_bank_mapping_is_usable_and_its_header_is_found_again(bank: str) -> None:
    rows = rows_of(bank)
    assert usable(rows, MAPPINGS[bank])
    header = rows[MAPPINGS[bank].header_row]
    assert find_header(rows, {fingerprint(header)}) == (MAPPINGS[bank].header_row, fingerprint(header))


def test_a_wrong_mapping_is_not_usable() -> None:
    rows = rows_of("pko")
    assert not usable(rows, MAPPINGS["pko"].model_copy(update={"amount_column": 1}))  # a date column
    assert not usable(rows, MAPPINGS["pko"].model_copy(update={"amount_column": 40}))  # no such column
    assert not usable(rows, MAPPINGS["pko"].model_copy(update={"amount_column": None}))


def test_debit_and_credit_columns() -> None:
    rows = [["Date", "Desc", "Debit", "Credit"], ["02/03/2026", "Shop", "54.20", ""], ["05/03/2026", "Pay", "", "8,450.00"]]
    mapping = Mapping(header_row=0, date_column=0, date_format="%d/%m/%Y", debit_column=2, credit_column=3,
                      decimal_separator=".", description_columns=[1])
    assert [(r.date, r.amount) for r in apply_mapping(rows, mapping)[0]] == [(date(2026, 3, 2), D("-54.20")), (date(2026, 3, 5), D("8450.00"))]


def test_amounts_and_dates() -> None:
    assert parse_amount("-1 234,50 PLN", ",") == D("-1234.50")
    assert parse_amount("1.234,50", ",") == D("1234.50")
    assert parse_amount("1,234.50", ".") == D("1234.50")
    assert parse_amount("+8450.00", ".") == D("8450.00")
    assert parse_amount("−5,00", ",") == D("-5.00")
    assert parse_amount("", ",") is None and parse_amount("PLN", ",") is None
    assert parse_date("2026-03-02 10:23:45", "%Y-%m-%d") == date(2026, 3, 2)
    assert parse_date("02.03.2026", "%d.%m.%Y") == date(2026, 3, 2)
    assert parse_date("Saldo", "%Y-%m-%d") is None


def test_header_fingerprint_ignores_cosmetics() -> None:
    assert fingerprint(["#Data operacji", "#Kwota", ""]) == fingerprint(["data operacji", " kwota "])
    assert fingerprint(["Data", "Kwota"]) != fingerprint(["Data", "Saldo"])


def test_dedupe_hashes_are_stable_and_count_identical_rows() -> None:
    parsed, _ = apply_mapping(rows_of("mbank"), MAPPINGS["mbank"])
    first, again = dedupe_hashes(parsed), dedupe_hashes(parsed)
    assert first == again
    assert len(set(first)) == len(first)  # the two identical Żabka rows get different keys


def test_utf8_with_a_bom_and_comma_separated() -> None:
    rows = read_table(decode("﻿Date,Amount,Description\n2026-03-01,-5.00,Coffee\n".encode()))
    assert rows[0] == ["Date", "Amount", "Description"]
