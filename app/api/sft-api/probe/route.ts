export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const response = await fetch("http://200.187.72.81.sslip.io:2999/rest/06/0101/API_V2_LFIS/api/v2/fiscal-book?DATEFROM=20261101&DATETO=20261113&DATEFIELD=ENTRY&CANCELLED=ALL&DELETED=N&PAGE=1&PAGESIZE=200", {
      method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8_000),
    });
    return Response.json({ connected: response.status === 401 && response.headers.get("server") === "HTTPREST", status: response.status,
      server: response.headers.get("server") }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ connected: false, error: error instanceof Error ? error.message : "Falha de conexão" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
