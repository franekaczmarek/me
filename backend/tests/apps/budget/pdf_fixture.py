"""A small made-up bank statement as a real text PDF (built by hand: no PDF library needed)."""

LINES = [
    "Bank Testowy S.A. - Wyciag z rachunku nr 3/2026",
    "Okres: 2026-03-01 - 2026-03-31          Saldo poczatkowe: 1 000,00 PLN",
    "",
    "Data        Opis                                         Kwota",
    "2026-03-02  BIEDRONKA 1234 KRAKOW platnosc karta          -54,20",
    "2026-03-04  Przelew: ANNA NOWAK - wynajem marzec        -2 500,00",
    "2026-03-05  Wynagrodzenie 02/2026 - ACME SP. Z O.O.     +8 450,00",
    "2026-03-08  NETFLIX.COM subskrypcja                       -89,99",
    "",
    "Saldo koncowe: 6 805,81 PLN",
]


def statement_pdf(lines: list[str] = LINES) -> bytes:
    text = "BT /F1 10 Tf 40 800 Td 14 TL\n" + "".join(
        "(" + line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") + ") Tj T*\n" for line in lines
    ) + "ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        f"<< /Length {len(text)} >>\nstream\n{text}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    ]
    out = b"%PDF-1.4\n"
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{body}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offsets).encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out
