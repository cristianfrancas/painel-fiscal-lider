"use client";

import { useEffect, useState } from "react";
import { XmlReceivedDashboard } from "./xml-received-dashboard";
import { NfseReceivedDashboard } from "./nfse-received-dashboard";
import { IssuedNfeDashboard } from "./issued-nfe-dashboard";
import { XmlPurchaseFlow } from "./xml-purchase-flow";
import type { XmlFlowRole } from "@/lib/portal-access";

export function XmlReceivedTabs({ owner = false, xmlAccess = false, flowAccess = false, flowRole = "comum" }: { owner?: boolean; xmlAccess?: boolean; flowAccess?: boolean; flowRole?: XmlFlowRole }) {
  const [selected, setSelected] = useState<"nfe" | "nfse">("nfe");
  const [nfeSource, setNfeSource] = useState<"recebidas" | "emitidas" | "fluxo">("recebidas");
  useEffect(() => {
    const timer = setTimeout(() => {
      const query = new URLSearchParams(window.location.search);
      if (query.get("tipo") === "nfse") setSelected("nfse");
      if (query.get("origem") === "emitidas") setNfeSource("emitidas");
      if (flowAccess && query.get("origem") === "fluxo") setNfeSource("fluxo");
    }, 0);
    return () => clearTimeout(timer);
  }, [flowAccess]);
  function choose(tab: "nfe" | "nfse") {
    setSelected(tab);
    const url = new URL(window.location.href);
    if (tab === "nfse") url.searchParams.set("tipo", "nfse"); else url.searchParams.delete("tipo");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  function chooseSource(source: "recebidas" | "emitidas" | "fluxo") {
    setNfeSource(source);
    const url = new URL(window.location.href);
    if (source !== "recebidas") url.searchParams.set("origem", source); else url.searchParams.delete("origem");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  if (!xmlAccess && flowAccess) return <XmlPurchaseFlow role={flowRole} owner={owner} />;
  return <>
    <div className="xml-type-tabs" role="tablist" aria-label="Tipo de documento fiscal">
      <button type="button" role="tab" id="xml-tab-nfe" aria-controls="xml-panel-nfe" aria-selected={selected === "nfe"} onClick={() => choose("nfe")}>NF-e</button>
      <button type="button" role="tab" id="xml-tab-nfse" aria-controls="xml-panel-nfse" aria-selected={selected === "nfse"} onClick={() => choose("nfse")}>NFS-e</button>
    </div>
    {selected === "nfe" && <div className="xml-source-tabs" role="tablist" aria-label="Origem da NF-e">
      <button type="button" role="tab" aria-selected={nfeSource === "recebidas"} onClick={() => chooseSource("recebidas")}>Recebidas</button>
      <button type="button" role="tab" aria-selected={nfeSource === "emitidas"} onClick={() => chooseSource("emitidas")}>Emitidas</button>
      {flowAccess && <button type="button" role="tab" aria-selected={nfeSource === "fluxo"} onClick={() => chooseSource("fluxo")}>Fluxo de lançamento</button>}
    </div>}
    <div role="tabpanel" id={`xml-panel-${selected}`} aria-labelledby={`xml-tab-${selected}`}>
      {selected === "nfe" ? nfeSource === "recebidas" ? <XmlReceivedDashboard /> : nfeSource === "emitidas" ? <IssuedNfeDashboard /> : flowAccess ? <XmlPurchaseFlow role={flowRole} owner={owner} /> : <XmlReceivedDashboard /> : <NfseReceivedDashboard />}
    </div>
    <style jsx>{`.xml-type-tabs,.xml-source-tabs{max-width:1440px;margin:26px auto 0;padding:0 22px;display:flex;gap:8px}.xml-source-tabs{margin-top:14px}.xml-type-tabs button,.xml-source-tabs button{background:var(--card);color:var(--foreground);border:1px solid var(--border);border-radius:10px;padding:12px 24px;font-size:16px;font-weight:750;cursor:pointer}.xml-type-tabs button[aria-selected="true"],.xml-source-tabs button[aria-selected="true"]{background:#276b4b;color:#fff;border-color:#276b4b}.xml-type-tabs button:focus-visible,.xml-source-tabs button:focus-visible{outline:2px solid #276b4b;outline-offset:2px}@media(max-width:600px){.xml-type-tabs{margin-top:12px}}`}</style>
  </>;
}
