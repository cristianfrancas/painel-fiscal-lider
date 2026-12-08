import { env } from "cloudflare:workers";
import { findSf1HeadersByNumber } from "./invoice-api";
import { normalizeNumber } from "./nfe-keys";
import { getStoredSftCredentials } from "./sft-api-credentials";
import { fetchPurchaseOrder, supplierMatches } from "./xml-purchase-orders";
import { compareXmlWithSf1, type ReceivedXmlNote } from "./xml-sf1-comparison";
import { nfseRecentStart } from "./nfse-period";
import { compareNfseWithSf1, normalizeSf1Date } from "./nfse-sf1-comparison";
import { parseNfseAmounts } from "./nfse-distribution";

type Candidate = ReceivedXmlNote & { kind: "nfe" | "nfse"; purchaseValue: string;
  monetaryValues: string | null; objectKey: string | null };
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
    const candidates = await env.DB.prepare(`SELECT i.id, i.branch, i.kind, i.accessKey, i.supplierName,
        i.supplierCnpj, i.invoiceNumber, i.issueDate, i.amountCents, i.canceled, i.hasFullXml,
        i.monetaryValues, i.objectKey, p.value AS purchaseValue
      FROM (
        SELECT id, branch, access_key AS accessKey, supplier_name AS supplierName,
          supplier_cnpj AS supplierCnpj, recipient_cnpj AS recipientCnpj,
          invoice_number AS invoiceNumber, issue_date AS issueDate, amount_cents AS amountCents,
          canceled, has_full_xml AS hasFullXml, has_summary AS hasSummary,
          'nfe' AS kind, substr(access_key, 7, 8) AS issuerBase,
          NULL AS monetaryValues, NULL AS objectKey FROM received_xml_invoices
        UNION ALL
        SELECT d.id, d.branch, d.access_key AS accessKey, d.supplier_name AS supplierName,
          d.supplier_cnpj AS supplierCnpj, d.recipient_cnpj AS recipientCnpj,
          d.invoice_number AS invoiceNumber, d.issue_date AS issueDate, d.amount_cents AS amountCents,
          d.canceled, 1 AS hasFullXml, 0 AS hasSummary,
          'nfse' AS kind, COALESCE(substr(d.supplier_cnpj, 1, 8), '') AS issuerBase,
          m.value AS monetaryValues,
          (SELECT object_key FROM received_nfse_files WHERE document_id = d.id AND kind = 'nfse'
            ORDER BY received_at DESC LIMIT 1) AS objectKey
        FROM received_nfse_documents AS d LEFT JOIN site_state AS m ON m.key = 'nfse_values:' || d.id
        WHERE d.issue_date >= ?
      ) AS i JOIN site_state AS p ON p.key = 'xml_purchase:' || i.id
      LEFT JOIN site_state AS b ON b.key = CASE WHEN i.kind = 'nfse' THEN 'nfse_sf1:' ELSE 'xml_sf1:' END || i.id
      WHERE i.canceled = 0 AND (i.hasSummary = 1 OR i.hasFullXml = 1)
        AND i.issuerBase <> substr(i.recipientCnpj, 1, 8)
        AND COALESCE(json_extract(b.value, '$.status'), '') <> 'booked'
      ORDER BY COALESCE(json_extract(p.value, '$.checkedAt'), '') ASC, i.id LIMIT 9`)
      .bind(nfseRecentStart()).all<Candidate>();
    for (let start = 0; start < candidates.results.length; start += 3) {
      const batch = await Promise.allSettled(candidates.results.slice(start, start + 3).map(async (invoice) => {
        const linked = JSON.parse(invoice.purchaseValue) as Link;
        if (!/^\d{1,12}$/.test(linked.number ?? "")) throw new Error("Número do pedido vinculado inválido.");
        const issuer = invoice.supplierCnpj || (invoice.kind === "nfe" ? invoice.accessKey.slice(6, 20) : "");
        const invoiceNumber = normalizeNumber(invoice.invoiceNumber ?? "") ||
          (invoice.kind === "nfe" ? normalizeNumber(invoice.accessKey.slice(25, 34)) : "");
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
          let status: "booked" | "unbooked" | "review";
          let detail: string;
          let entryDate: string | null;
          if (invoice.kind === "nfse") {
            let amounts: { grossAmountCents: number | null; netAmountCents: number | null } | null = null;
            try {
              const cached = invoice.monetaryValues ? JSON.parse(invoice.monetaryValues) as { version?: number; grossAmountCents?: number | null; netAmountCents?: number | null } : null;
              if (cached?.version === 1) amounts = { grossAmountCents: cached.grossAmountCents ?? null,
                netAmountCents: cached.netAmountCents ?? null };
            } catch { /* Releitura do XML abaixo. */ }
            if (!amounts && invoice.objectKey && env.BUCKET) {
              const object = await env.BUCKET.get(invoice.objectKey);
              if (object) {
                try {
                  amounts = parseNfseAmounts(await object.text());
                  await env.DB!.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
                    .bind(`nfse_values:${invoice.id}`, JSON.stringify({ version: 1, ...amounts })).run();
                } catch (error) { console.error(`Falha ao ler valores da NFS-e ${invoice.id}:`, error); }
              }
            }
            const compared = compareNfseWithSf1([{ id: invoice.id, invoiceNumber: invoice.invoiceNumber,
              supplierCnpj: invoice.supplierCnpj, issueDate: invoice.issueDate, canceled: invoice.canceled,
              grossAmountCents: amounts?.grossAmountCents ?? null, netAmountCents: amounts?.netAmountCents ?? null }], sf1Result.value)[0];
            status = compared.status;
            detail = compared.detail;
            entryDate = normalizeSf1Date(compared.sf1?.entryDate);
          } else {
            const compared = compareXmlWithSf1([invoice], sf1Result.value).rows[0];
            status = compared.status === "conferida" ? "booked" : compared.status === "nao_localizada" ? "unbooked" : "review";
            detail = compared.detail;
            entryDate = compared.sf1?.entryDate ?? null;
          }
          const value = JSON.stringify({ status, detail, entryDate, checkedAt });
          await env.DB!.prepare("INSERT INTO site_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(`${invoice.kind === "nfse" ? "nfse_sf1" : "xml_sf1"}:${invoice.id}`, value).run();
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
