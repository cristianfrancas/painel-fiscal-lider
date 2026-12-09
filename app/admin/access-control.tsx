"use client";

import { useState } from "react";
import { BRANCH_NAMES, PORTAL_MODULES, type PortalAccess, type PortalModule } from "@/lib/portal-access";
import type { ViewerAccount } from "@/lib/viewer-auth";
import { RhSuppliers } from "./rh-suppliers";

const emptyAccess = (): PortalAccess => ({
  modules: Object.fromEntries(PORTAL_MODULES.map(({ key }) => [key, false])) as PortalAccess["modules"],
  branchCodes: null,
  xmlFlowRole: "comum",
});

function AccessEditor({ value, onChange, disabled, idPrefix }: { value: PortalAccess; onChange: (value: PortalAccess) => void; disabled?: boolean; idPrefix: string }) {
  function toggleModule(key: PortalModule, checked: boolean) {
    const modules = { ...value.modules, [key]: checked };
    if (key === "apuracao" && !checked) modules.ajustes = false;
    if (key === "crm" && !checked) modules.modalidadesCrm = false;
    onChange({ ...value, modules });
  }
  return <div className="access-editor">
    <fieldset disabled={disabled}><legend>Funções liberadas</legend><div className="access-permission-grid">
      {PORTAL_MODULES.map(({ key, label }) => <label key={key} className="access-permission">
        <input type="checkbox" checked={value.modules[key]} disabled={disabled || (key === "ajustes" && !value.modules.apuracao) || (key === "modalidadesCrm" && !value.modules.crm)} onChange={(event) => toggleModule(key, event.target.checked)} />
        <span>{label}{key === "atualizarSft" && <small className="block">Atualiza todas as filiais com o acesso pessoal do Protheus</small>}</span>
      </label>)}
    </div></fieldset>
    <fieldset disabled={disabled || !value.modules.fluxoXml}><legend>Perfil no fluxo de lançamento</legend>
      <div className="access-scope-options"><label><input type="radio" name={`xml-role-${idPrefix}`} checked={value.xmlFlowRole === "comum"} onChange={() => onChange({ ...value, xmlFlowRole: "comum" })} /> Usuário comum: filiais permitidas, sem fornecedores restritos</label>
      <label><input type="radio" name={`xml-role-${idPrefix}`} checked={value.xmlFlowRole === "rh"} onChange={() => onChange({ ...value, xmlFlowRole: "rh" })} /> RH: todas as notas e filiais</label>
      <label><input type="radio" name={`xml-role-${idPrefix}`} checked={value.xmlFlowRole === "fiscal"} onChange={() => onChange({ ...value, xmlFlowRole: "fiscal" })} /> Fiscal: todas as notas e filiais; pode recusar escrituração</label></div>
    </fieldset>
    <fieldset disabled={disabled}><legend>Filiais permitidas (RH e fiscal veem todas no fluxo de lançamento)</legend>
      <div className="access-scope-options"><label><input type="radio" name={`scope-${idPrefix}`} checked={value.branchCodes === null} onChange={() => onChange({ ...value, branchCodes: null })} /> Todas as filiais</label><label><input type="radio" name={`scope-${idPrefix}`} checked={value.branchCodes !== null} onChange={() => onChange({ ...value, branchCodes: [] })} /> Selecionar filiais</label></div>
      {value.branchCodes !== null && <div className="access-branch-grid">{Object.entries(BRANCH_NAMES).map(([code, name]) => <label key={code}><input type="checkbox" checked={value.branchCodes?.includes(code) ?? false} onChange={(event) => onChange({ ...value, branchCodes: event.target.checked ? [...(value.branchCodes ?? []), code] : (value.branchCodes ?? []).filter((item) => item !== code) })} /> {code} · {name}</label>)}</div>}
    </fieldset>
  </div>;
}

function AccountCard({ account, busy, onSubmit, onDelete }: {
  account: ViewerAccount; busy: boolean;
  onSubmit: (method: "PATCH", body: object, message: string) => Promise<boolean>;
  onDelete: (account: ViewerAccount) => void;
}) {
  const [access, setAccess] = useState<PortalAccess>(account.portalAccess);
  const [resetOpen, setResetOpen] = useState(false);
  const [password, setPassword] = useState("");
  const granted = PORTAL_MODULES.filter(({ key }) => account.portalAccess.modules[key]).length;
  const branchLabel = account.portalAccess.branchCodes === null ? "Todas as filiais" : account.portalAccess.branchCodes.join(", ") || "Nenhuma filial";
  return <details className="access-account-card"><summary><strong>{account.username}</strong><span>{account.active ? "Ativo" : "Bloqueado"} · {granted} função(ões) · {branchLabel}</span></summary>
    <div className="access-account-body"><p className="toolbox-muted">Último acesso: {account.lastLoginAt ? new Date(account.lastLoginAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "ainda não acessou"}</p>
      <AccessEditor value={access} onChange={setAccess} disabled={busy} idPrefix={account.username} />
      <div className="access-actions"><button className="primary-button" type="button" disabled={busy || (access.branchCodes !== null && !access.branchCodes.length)} onClick={() => void onSubmit("PATCH", { username: account.username, action: "set_portal_access", portalAccess: access }, "Funções e filiais atualizadas.")}>Salvar funções e filiais</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => void onSubmit("PATCH", { username: account.username, action: "set_active", active: !account.active }, account.active ? "Conta bloqueada." : "Conta ativada.")}>{account.active ? "Bloquear usuário" : "Ativar usuário"}</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => setResetOpen(!resetOpen)}>Redefinir senha</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => onDelete(account)}>Excluir usuário</button></div>
      {resetOpen && <form className="access-reset" onSubmit={(event) => { event.preventDefault(); void onSubmit("PATCH", { username: account.username, action: "reset", password }, "Senha redefinida. A pessoa deverá trocá-la no próximo acesso.").then((ok) => { if (ok) { setResetOpen(false); setPassword(""); } }); }}><label className="filter-label" htmlFor={`reset-${account.username}`}>Nova senha temporária de 6 dígitos</label><div><input id={`reset-${account.username}`} type="password" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value.replace(/\D/g, "").slice(0, 6))} /><button className="primary-button" disabled={busy || !/^\d{6}$/.test(password)}>Salvar senha</button></div></form>}
    </div>
  </details>;
}

export function AccessControl({ initialAccounts, ownerEmail }: { initialAccounts: ViewerAccount[] | null; ownerEmail: string }) {
  const [accounts, setAccounts] = useState(initialAccounts);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newAccess, setNewAccess] = useState<PortalAccess>(emptyAccess);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [deleting, setDeleting] = useState<ViewerAccount | null>(null);

  async function submit(method: "POST" | "PATCH" | "DELETE", body: object, message: string): Promise<boolean> {
    setBusy(true); setFeedback(null);
    try {
      const response = await fetch("/api/access", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
      const result = await response.json() as { error?: string; accounts?: ViewerAccount[] };
      if (!response.ok || !result.accounts) throw new Error(result.error ?? "Não foi possível atualizar o acesso.");
      setAccounts(result.accounts); setFeedback({ ok: true, message });
      return true;
    } catch (error) { setFeedback({ ok: false, message: error instanceof Error ? error.message : "Falha ao salvar." }); return false; }
    finally { setBusy(false); }
  }

  return <div className="space-y-4">
    <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">CONTROLE DE ACESSO</p><h3>Usuários, funções e filiais</h3></div></div><p className="access-description">Defina as funções e as filiais de cada conta no mesmo lugar. Os acessos atuais permanecem como estão até você salvar uma alteração. A conta administradora {ownerEmail} tem acesso completo.</p></section>
    <section className="surface-card"><h3 className="mb-4 text-xl font-bold">Criar usuário</h3><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit("POST", { username, password, portalAccess: newAccess }, "Usuário criado com os acessos selecionados.").then((ok) => { if (ok) { setUsername(""); setPassword(""); setNewAccess(emptyAccess()); } }); }}>
      <div className="access-create-fields"><label>Usuário<input type="text" required minLength={3} maxLength={32} autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="nome.sobrenome" /></label><label>Senha temporária de 6 dígitos<input type="password" inputMode="numeric" required pattern="[0-9]{6}" minLength={6} maxLength={6} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label></div>
      <AccessEditor value={newAccess} onChange={setNewAccess} disabled={busy} idPrefix="new" /><button className="primary-button" type="submit" disabled={busy || !/^\d{6}$/.test(password) || (newAccess.branchCodes !== null && !newAccess.branchCodes.length)}>Criar usuário</button>
    </form></section>
    {feedback && <p role={feedback.ok ? "status" : "alert"} className={feedback.ok ? "upload-success" : "upload-error"}>{feedback.message}</p>}
    <RhSuppliers />
    <section className="surface-card"><div className="surface-heading"><h3>Contas cadastradas</h3><span className="surface-note">{accounts?.length ?? 0} usuário(s)</span></div>{!accounts && <p className="storage-warning">Não foi possível carregar as contas. Atualize a página.</p>}{accounts?.length === 0 && <p className="empty-note">Ainda não há usuários cadastrados.</p>}<div className="access-account-list">{accounts?.map((account) => <AccountCard key={account.username} account={account} busy={busy} onSubmit={submit} onDelete={setDeleting} />)}</div></section>
    {deleting && <div className="access-confirm-backdrop" role="presentation"><div className="surface-card access-confirm" role="dialog" aria-modal="true" aria-label="Excluir usuário"><h3>Excluir {deleting.username}?</h3><p className="toolbox-muted mt-2">O acesso e as sessões serão encerrados. As anotações dessa conta no CRM também serão removidas.</p><div className="access-actions mt-4"><button className="danger-button" type="button" disabled={busy} onClick={() => void submit("DELETE", { username: deleting.username }, "Usuário excluído.").then((ok) => { if (ok) setDeleting(null); })}>Excluir usuário</button><button className="text-button" type="button" disabled={busy} onClick={() => setDeleting(null)}>Cancelar</button></div></div></div>}
  </div>;
}
