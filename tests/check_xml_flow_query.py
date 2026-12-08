"""Check that the live flow refresh query finds linked NF-e and NFS-e."""

import json
import sqlite3
from pathlib import Path


source = (Path(__file__).resolve().parents[1] / "lib/xml-flow-refresh.ts").read_text(encoding="utf-8")
start = source.index("const candidates = await env.DB.prepare(`") + len("const candidates = await env.DB.prepare(`")
end = source.index("`)", start)
query = source[start:end]

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE site_state (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE received_xml_invoices (
  id TEXT PRIMARY KEY, branch TEXT, access_key TEXT, supplier_name TEXT, supplier_cnpj TEXT,
  recipient_cnpj TEXT, invoice_number TEXT, issue_date TEXT, amount_cents INTEGER,
  canceled INTEGER, has_full_xml INTEGER, has_summary INTEGER
);
CREATE TABLE received_nfse_documents (
  id TEXT PRIMARY KEY, branch TEXT, access_key TEXT, supplier_name TEXT, supplier_cnpj TEXT,
  recipient_cnpj TEXT, invoice_number TEXT, issue_date TEXT, amount_cents INTEGER, canceled INTEGER
);
CREATE TABLE received_nfse_files (document_id TEXT, kind TEXT, object_key TEXT, received_at TEXT);
""")

for suffix, booked in [("1", False), ("2", True)]:
    note_id = f"0101:nfe{suffix}"
    db.execute("INSERT INTO received_xml_invoices VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", (
        note_id, "0101", "12345612345678901234", "Fornecedor", "12345678901234",
        "99999999999999", suffix, "2026-12-08", 100000, 0, 1, 1,
    ))
    db.execute("INSERT INTO site_state VALUES (?,?)", (f"xml_purchase:{note_id}", json.dumps({"checkedAt": "2026-12-08"})))
    if booked:
        db.execute("INSERT INTO site_state VALUES (?,?)", (f"xml_sf1:{note_id}", json.dumps({"status": "booked"})))

nfse_id = "0102:nfse1"
db.execute("INSERT INTO received_nfse_documents VALUES (?,?,?,?,?,?,?,?,?,?)", (
    nfse_id, "0102", "nfse-key", "Prestador", "12345678901234", "99999999999999", "3",
    "2026-12-08", 50000, 0,
))
db.execute("INSERT INTO site_state VALUES (?,?)", (f"xml_purchase:{nfse_id}", json.dumps({"checkedAt": "2026-12-08"})))

rows = db.execute(query, ("2026-10-01",)).fetchall()
assert {row[0] for row in rows} == {"0101:nfe1", nfse_id}, rows

note_id = "0101:nfe1"
purchase_key = f"xml_purchase:{note_id}"
refusal_key = f"xml_purchase_refusal:{note_id}"
refusal = json.dumps({"reason": "Pedido incorreto", "rejectedBy": "fiscal", "rejectedAt": "2026-12-08T12:00:00Z"})
changed = db.execute("UPDATE site_state SET key = ?, value = ? WHERE key = ? AND value = ?", (
    refusal_key, refusal, purchase_key, json.dumps({"checkedAt": "2026-12-08"}),
))
assert changed.rowcount == 1
assert db.execute("SELECT value FROM site_state WHERE key = ?", (purchase_key,)).fetchone() is None
assert json.loads(db.execute("SELECT value FROM site_state WHERE key = ?", (refusal_key,)).fetchone()[0])["reason"] == "Pedido incorreto"
print("Conferência SQL e devolução atômica da nota: OK")
