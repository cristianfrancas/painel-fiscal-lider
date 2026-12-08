import { env } from "cloudflare:workers";
import { findSf1HeadersByNumber } from "./invoice-api";
import { normalizeNumber } from "./nfe-keys";
import { getStoredSftCredentials } from "./sft-api-credentials";
import { fetchPurchaseOrder, supplierMatches } from "./xml-purchase-orders";
import { compareXmlWithSf1, type ReceivedXmlNote } from "./xml-sf1-comparison";

type Candidate = ReceivedXmlNote & { purchaseValue: string };
type Link = { number: string; supplierCnpj: string; approvalStatus: string; status: string; total: number | null;
  checkedAt: string; lastCheckError?: string; [key: string]: unknown };

export async function refreshXmlFlow(): Promise<{ checked: number; booked: number; approvalsChanged: number; failures: number; skipped?: boolean }> {
  if (!env.DB) throw new Error("Banco de dados indisponível.");
  const now = new Date().toISOString();
  const lease = new Date(Date.now() + 110_000).toISOString();
  const claim = await env.DB.prepare("INSERT INTO site_state (key, value) VALUES ('xml_flow_refresh_lease', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE site_state.value < ?")
    .bind(lease, now).run();
  if (claim.meta.changes !== 1) return { checked: 0, booked: 0, approvalsChanged: 0, failures: 0, skipped: true };
  const stats = { checked: 0, booked: 0, approvalsChanged: 0, failures: 0 };
  try {
    const base = env.SFT_API_BASE_URL?.trim();
    const credentials = await getStoredSftCredentials();
    if (!base || !credentials) throw new Error("Acesso guardado ao Protheus não disponível.");
    const candidates = await env.DB.prepare(`SELECT i.id, i.branch, i.access_key AS accessKey, i.supplier_name AS supplierName,
        i.supplier_cnpj AS supplierCnpj, i.invoice_number AS invoiceNumber, i.issue_date AS issueDate,
        i.amount_cents AS amountCents, i.canceled, i.has_full_xml AS hasFullXml, p.value AS purchaseValue
      FROM received_xml_invoices AS i JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
      LEFT JOIN site_state AS b ON b.key = 'xml_sf1:' || i.id
      WHERE i.canceled = 0 AND (i.has_summary = 1 OR i.has_full_xml = 1)
        AND substr(i.access_key, 7, 8) <> substr(i.recipient_cnpj, 1, 8)
        AND COALESCE(json_extract(b.value, '$.status'), '') <> 'booked'
      ORDER BY COALESCE(json_extract(p.value, '$.checkedAt'), '') ASC, i.id LIMIT 9`).all<Candidate>();
    for (let start = 0; start < candidates.results.length; start += 3) {
      const batch = await Promise.allSettled(candidates.results.slice(start, start + 3).map(async (invoice) => {
        const linked = JSON.parse(invoice.purchaseValue) as Link;
        if (!/^\d{1,12}$/.test(linked.number ?? "")) throw new Error("Número do pedido vinculado inválido.");
        const issuer = invoice.supplierCnpj || invoice.accessKey.slice(6, 20);
        const invoiceNumber = normalizeNumber(invoice.invoiceNumber ?? "") || normalizeNumber(invoice.accessKey.slice(25, 34));
        if (!/^\d{1,12}$/.test(invoiceNumber)) throw new Error("Número da NF-e inválido para a SF1.");
        const [purchaseResult, sf1Result] = await Promise.allSettled([
          fetchPurchaseOrder(invoice.branch, linked.number),
          findSf1HeadersByNumber(base, invoice.branch, invoiceNumber, credentials),
        ]);
        const checkedAt = new Date().toISOString();
        const nextLink: Link = { ...linked, checkedAt };
        if (purchaseResult.status === "fulfilled" && supplierMatches(issuer, purchaseResult.value.supplierCnpj)) {
          const purchase = purchaseResult.value;
          if (linked.approvalStatus !== purchase.approvalStatus) stats.approvalsChanged++;
          Object.assign(nextLink, { approvalStatus: purchase.approvalStatus, status: purchase.status,
            total: purchase.total, supplierCnpj: purchase.supplierCnpj, supplierName: purchase.supplierName });
          delete nextLink.lastCheckError;
        } else {
          stats.failures++;
          nextLink.lastCheckError = purchaseResult.status === "rejected"
            ? (purchaseResult.reason instanceof Error ? purchaseResult.reason.message : "Falha ao consultar pedido.")
            : "Fornecedor do pedido divergente da NF-e.";
        }
        await env.DB!.prepare("UPDATE site_state SET value = ? WHERE key = ? AND value = ?")
          .bind(JSON.stringify(nextLink), `xml_purchase:${invoice.id}`, invoice.purchaseValue).run();
        if (sf1Result.status === "fulfilled") {
          const compared = compareXmlWithSf1([invoice], sf1Result.value).rows[0];
          const status = compared.status === "conferida" ? "booked" : compared.status === "nao_localizada" ? "unbooked" : "review";
          const value = JSON.stringify({ status, detail: compared.detail, sf1Status: compared.status,
            entryDate: compared.sf1?.entryDate ?? null, checkedAt });
          await env.DB!.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(`xml_sf1:${invoice.id}`, value).run();
          if (status === "booked") stats.booked++;
        } else { stats.failures++; console.error(`Falha na consulta SF1 do fluxo ${invoice.branch}/${invoice.id}:`, sf1Result.reason); }
        stats.checked++;
      }));
      for (const result of batch) if (result.status === "rejected") { stats.failures++; console.error("Falha ao atualizar nota do fluxo:", result.reason); }
    }
    return stats;
  } finally {
    await env.DB.prepare("DELETE FROM site_state WHERE key = 'xml_flow_refresh_lease' AND value = ?").bind(lease).run();
  }
}
