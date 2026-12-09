import { env } from "cloudflare:workers";
import { findSf1HeadersByNumber } from "./invoice-api";
import { normalizeNumber } from "./nfe-keys";
import { getStoredSftCredentials } from "./sft-api-credentials";
import { fetchPurchaseOrders, supplierMatches } from "./xml-purchase-orders";
import { linkedOrders, makePurchaseLink, type XmlPurchaseLink } from "./xml-purchase-link";
import { compareXmlWithSf1, type ReceivedXmlNote } from "./xml-sf1-comparison";
import { XML_FLOW_START } from "./xml-flow-period";
import { compareNfseWithSf1, normalizeSf1Date } from "./nfse-sf1-comparison";
import { parseNfseAmounts } from "./nfse-distribution";

type Candidate = ReceivedXmlNote & { kind: "nfe" | "nfse"; purchaseValue: string;
  monetaryValues: string | null; objectKey: string | null };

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
    const candidates = await env.DB.prepare(`SELECT COALESCE(n.id, s.id) AS id,
        COALESCE(n.branch, s.branch) AS branch, CASE WHEN n.id IS NOT NULL THEN 'nfe' ELSE 'nfse' END AS kind,
        COALESCE(n.access_key, s.access_key) AS accessKey,
        COALESCE(n.supplier_name, s.supplier_name) AS supplierName,
        COALESCE(n.supplier_cnpj, s.supplier_cnpj) AS supplierCnpj,
        COALESCE(n.invoice_number, s.invoice_number) AS invoiceNumber,
        COALESCE(n.issue_date, s.issue_date) AS issueDate,
        COALESCE(n.amount_cents, s.amount_cents) AS amountCents,
        COALESCE(n.canceled, s.canceled) AS canceled,
        CASE WHEN n.id IS NOT NULL THEN n.has_full_xml ELSE 1 END AS hasFullXml,
        m.value AS monetaryValues,
        (SELECT object_key FROM received_nfse_files WHERE document_id = s.id AND kind = 'nfse'
          ORDER BY received_at DESC LIMIT 1) AS objectKey,
        p.value AS purchaseValue
      FROM site_state AS p
      LEFT JOIN received_xml_invoices AS n ON n.id = substr(p.key, 14)
      LEFT JOIN received_nfse_documents AS s ON s.id = substr(p.key, 14)
      LEFT JOIN site_state AS b ON b.key = CASE WHEN n.id IS NOT NULL THEN 'xml_sf1:' || n.id ELSE 'nfse_sf1:' || s.id END
      LEFT JOIN site_state AS m ON m.key = 'nfse_values:' || s.id
      WHERE p.key >= 'xml_purchase:' AND p.key < 'xml_purchase;'
        AND COALESCE(n.canceled, s.canceled) = 0
        AND (n.has_summary = 1 OR n.has_full_xml = 1 OR s.id IS NOT NULL)
        AND (n.id IS NULL OR substr(n.access_key, 7, 8) <> substr(n.recipient_cnpj, 1, 8))
        AND COALESCE(n.issue_date, s.issue_date) >= ?
        AND (s.id IS NULL OR COALESCE(substr(s.supplier_cnpj, 1, 8), '') <> substr(s.recipient_cnpj, 1, 8))
        AND COALESCE(json_extract(b.value, '$.status'), '') <> 'booked'
        AND NOT EXISTS (SELECT 1 FROM site_state AS nr WHERE nr.key = 'xml_nao_realizada:' || COALESCE(n.id, s.id))
      ORDER BY COALESCE(json_extract(p.value, '$.checkedAt'), '') ASC, p.key LIMIT 9`)
      .bind(XML_FLOW_START).all<Candidate>();
    for (let start = 0; start < candidates.results.length; start += 3) {
      const batch = await Promise.allSettled(candidates.results.slice(start, start + 3).map(async (invoice) => {
        const linked = JSON.parse(invoice.purchaseValue) as XmlPurchaseLink;
        const numbers = linkedOrders(linked).map((order) => order.number);
        if (!numbers.length || numbers.some((number) => !/^\d{1,12}$/.test(number))) throw new Error("Número do pedido vinculado inválido.");
        const issuer = invoice.supplierCnpj || (invoice.kind === "nfe" ? invoice.accessKey.slice(6, 20) : "");
        const invoiceNumber = normalizeNumber(invoice.invoiceNumber ?? "") ||
          (invoice.kind === "nfe" ? normalizeNumber(invoice.accessKey.slice(25, 34)) : "");
        if (!/^\d{1,12}$/.test(invoiceNumber)) throw new Error("Número da NF-e inválido para a SF1.");
        const [purchaseResult, sf1Result] = await Promise.allSettled([
          fetchPurchaseOrders(invoice.branch, numbers),
          findSf1HeadersByNumber(base, invoice.branch, invoiceNumber, credentials),
        ]);
        const checkedAt = new Date().toISOString();
        let nextLink: XmlPurchaseLink = { ...linked, checkedAt };
        if (purchaseResult.status === "fulfilled" && purchaseResult.value.every((order) => supplierMatches(issuer, order.supplierCnpj))) {
          nextLink = makePurchaseLink(purchaseResult.value, linked.linkedBy, linked);
          if (linked.approvalStatus !== nextLink.approvalStatus) stats.approvalsChanged++;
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
