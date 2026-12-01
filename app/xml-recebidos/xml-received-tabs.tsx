"use client";

import { useEffect, useState } from "react";
import { XmlReceivedDashboard } from "./xml-received-dashboard";
import { NfseReceivedDashboard } from "./nfse-received-dashboard";

export function XmlReceivedTabs() {
  const [selected, setSelected] = useState<"nfe" | "nfse">("nfe");
  useEffect(() => { if (new URLSearchParams(window.location.search).get("tipo") === "nfse") setSelected("nfse"); }, []);
  function choose(tab: "nfe" | "nfse") {
    setSelected(tab);
    const url = new URL(window.location.href);
    if (tab === "nfse") url.searchParams.set("tipo", "nfse"); else url.searchParams.delete("tipo");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  return <>
    <div className="xml-type-tabs" role="tablist" aria-label="Tipo de documento fiscal">
      <button type="button" role="tab" id="xml-tab-nfe" aria-controls="xml-panel-nfe" aria-selected={selected === "nfe"} onClick={() => choose("nfe")}>NF-e</button>
      <button type="button" role="tab" id="xml-tab-nfse" aria-controls="xml-panel-nfse" aria-selected={selected === "nfse"} onClick={() => choose("nfse")}>NFS-e</button>
    </div>
    <div role="tabpanel" id={`xml-panel-${selected}`} aria-labelledby={`xml-tab-${selected}`}>
      {selected === "nfe" ? <XmlReceivedDashboard /> : <NfseReceivedDashboard />}
    </div>
    <style jsx>{`.xml-type-tabs{max-width:1440px;margin:26px auto 0;padding:0 22px;display:flex;gap:8px}.xml-type-tabs button{background:var(--card);color:var(--foreground);border:1px solid var(--border);border-radius:10px;padding:12px 24px;font-size:16px;font-weight:750;cursor:pointer}.xml-type-tabs button[aria-selected="true"]{background:#276b4b;color:#fff;border-color:#276b4b}.xml-type-tabs button:focus-visible{outline:2px solid #276b4b;outline-offset:2px}@media(max-width:600px){.xml-type-tabs{margin-top:12px}}`}</style>
  </>;
}
