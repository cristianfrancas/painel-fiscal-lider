import { env } from "cloudflare:workers";
import { getXmlActor } from "@/lib/fiscal-access";
import { getStoredSftCredentials } from "@/lib/sft-api-credentials";
import { getTransferConfig } from "@/lib/transfer-store";
import { fetchIssuedNfe, validatedIssuedXml } from "@/lib/issued-nfe-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await getXmlActor();
  if (!actor?.owner) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const branch = params.get("branch") ?? "";
  const invoice = params.get("invoice") ?? "";
  const series = params.get("series") ?? "";
  if (!/^01\d{2}$/.test(branch) || !/^\d{1,12}$/.test(invoice) || !/^[A-Za-z0-9]{1,5}$/.test(series)) return new Response(null, { status: 400 });
  try {
    const config = await getTransferConfig();
    const filial = config.branches.find((item) => item.code === branch && item.active);
    const base = env.SFT_API_BASE_URL?.trim();
    const credentials = await getStoredSftCredentials();
    if (!filial || !base || !credentials) return Response.json({ error: "Filial ou acesso ao Protheus indisponível." }, { status: 503 });
    const note = await fetchIssuedNfe(base, branch, invoice, series, credentials);
    if (!note) return Response.json({ found: false }, { headers: { "Cache-Control": "no-store" } });
    let xmlBytes = 0;
    let validationError = "";
    if (note.xmlBase64) {
      try { xmlBytes = validatedIssuedXml(note, filial.cnpj).byteLength; }
      catch (error) { validationError = error instanceof Error ? error.message : "XML inválido."; }
    }
    return Response.json({ found: true, branch, invoice: note.invoice, series: note.series,
      apiVersion: "1.0.1", foundInTss: note.foundInTss, authorized: note.authorized,
      canceled: note.canceled, deletedInProtheus: note.deletedInProtheus,
      accessKey: note.accessKey, xmlBytes, validationError, noteError: note.error.slice(0, 300) },
    { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Não foi possível testar a API." }, { status: 502 });
  }
}
