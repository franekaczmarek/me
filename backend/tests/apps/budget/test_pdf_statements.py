from app.apps.budget.pdf_statements import PdfAnswer, check, is_pdf
from tests.apps.budget.pdf_fixture import statement_pdf


def answer(**changes: object) -> PdfAnswer:
    base = {
        "bank": "Bank Testowy", "opening_balance": "1000.00", "closing_balance": "6805.81",
        "transactions": [
            {"date": "2026-03-02", "amount": "-54.20", "description": "BIEDRONKA 1234  KRAKOW", "payee": ""},
            {"date": "2026-03-04", "amount": "-2500.00", "description": "Przelew wynajem", "payee": "ANNA NOWAK"},
            {"date": "2026-03-05", "amount": "8450.00", "description": "Wynagrodzenie 02/2026", "payee": "ACME"},
            {"date": "2026-03-08", "amount": "-89.99", "description": "NETFLIX.COM", "payee": ""},
        ],
    }
    return PdfAnswer.model_validate(base | changes)


def test_rows_are_read_and_the_balances_add_up() -> None:
    rows, skipped, warning = check(answer())
    assert (len(rows), skipped, warning) == (4, 0, None)
    assert (str(rows[0].amount), rows[0].description, rows[1].payee) == ("-54.20", "BIEDRONKA 1234 KRAKOW", "ANNA NOWAK")


def test_a_missed_transaction_shows_as_a_warning() -> None:
    a = answer()
    rows, _, warning = check(a.model_copy(update={"transactions": a.transactions[:3]}))
    assert len(rows) == 3
    assert warning and "add up to 5895.80" in warning and "from 1000.00 to 6805.81" in warning


def test_unreadable_rows_are_left_out_with_a_warning() -> None:
    a = answer()
    bad = [*a.transactions, {"date": "8 March", "amount": "-1", "description": "x", "payee": ""},
           {"date": "2026-03-09", "amount": "0.00", "description": "info", "payee": ""}]
    rows, skipped, warning = check(PdfAnswer.model_validate({**a.model_dump(), "transactions": bad}))
    assert (len(rows), skipped) == (4, 2)
    assert warning == "2 rows couldn't be read: check the rows against the PDF before importing."


def test_without_balances_theres_nothing_to_check() -> None:
    assert check(answer(opening_balance=None))[2] is None


def test_pdfs_are_recognised() -> None:
    assert is_pdf(statement_pdf(), "statement.bin")
    assert is_pdf(b"not really", "Wyciag.PDF")
    assert not is_pdf(b"Data;Kwota\n", "pko.csv")
