"use client";

import { useState, type FormEvent } from "react";

export function ViewerLogin({ adminSignInPath }: { adminSignInPath: string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/viewer/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
        credentials: "same-origin",
      });
      const result = await response.json() as { error?: string; mustChangePassword?: boolean };
      if (!response.ok) throw new Error(result.error ?? "Não foi possível entrar.");
      window.location.assign(result.mustChangePassword ? "/trocar-senha" : "/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível entrar.");
      setPending(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <img className="auth-logo" src="/lider-logo.png" alt="Líder Construção a seco" />
        <p className="section-eyebrow">CANCELAMENTOS</p>
        <h1>Acessar painel</h1>
        <p>Use o usuário e a senha fornecidos pelo administrador.</p>
        <form onSubmit={signIn} className="auth-form">
          <label htmlFor="viewer-username">Usuário</label>
          <input id="viewer-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={32} value={username} onChange={(event) => setUsername(event.target.value)} disabled={pending} />
          <label htmlFor="viewer-password">Senha</label>
          <input id="viewer-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} disabled={pending} />
          {error && <p className="upload-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={pending}>{pending ? "Entrando…" : "Entrar"}</button>
        </form>
        <p className="auth-help">Esqueceu a senha? Peça ao administrador para redefini-la.</p>
        <a className="auth-admin-link" href={adminSignInPath} target="_top">Sou administrador · entrar com ChatGPT</a>
      </section>
    </main>
  );
}
