"use client";

import { useState, type FormEvent } from "react";

export function ChangePassword({ username, firstAccess }: { username: string; firstAccess: boolean }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (nextPassword !== confirmation) {
      setError("A confirmação não corresponde à nova senha.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/viewer/change-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, nextPassword }),
        credentials: "same-origin",
      });
      const result = await response.json() as { error?: string; ok?: boolean };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Não foi possível trocar a senha.");
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível trocar a senha.");
      setPending(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <img className="auth-logo" src="/lider-logo.png" alt="Líder Construção a seco" />
        <p className="section-eyebrow">CONTA {username.toUpperCase()}</p>
        <h1>{firstAccess ? "Defina sua senha" : "Trocar senha"}</h1>
        <p>{firstAccess ? "Antes de consultar o painel, substitua a senha temporária recebida do administrador." : "Escolha uma nova senha para sua conta."}</p>
        <form onSubmit={change} className="auth-form">
          <label htmlFor="current-password">Senha atual</label>
          <input id="current-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} disabled={pending} />
          <label htmlFor="new-password">Nova senha</label>
          <input id="new-password" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" minLength={6} maxLength={6} required value={nextPassword} onChange={(event) => setNextPassword(event.target.value.replace(/\D/g, "").slice(0, 6))} disabled={pending} />
          <label htmlFor="confirm-password">Confirme a nova senha</label>
          <input id="confirm-password" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" minLength={6} maxLength={6} required value={confirmation} onChange={(event) => setConfirmation(event.target.value.replace(/\D/g, "").slice(0, 6))} disabled={pending} />
          <p className="auth-hint">Use exatamente 6 dígitos. Não reutilize a senha temporária.</p>
          {error && <p className="upload-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={pending}>{pending ? "Salvando…" : "Salvar senha"}</button>
        </form>
      </section>
    </main>
  );
}
