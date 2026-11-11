"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const current = () => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    setTheme(current());
    const syncFromAnotherTab = (event: StorageEvent) => {
      if (event.key !== "lider-theme") return;
      const next = event.newValue === "dark" ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    window.addEventListener("storage", syncFromAnotherTab);
    return () => window.removeEventListener("storage", syncFromAnotherTab);
  }, []);

  function toggle() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { window.localStorage.setItem("lider-theme", next); } catch { /* O tema continua ativo nesta aba. */ }
  }

  return <button className="theme-toggle" type="button" onClick={toggle}
    aria-label={theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro"}
    title={theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro"}>
    {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    <span>{theme === "dark" ? "Modo claro" : "Modo escuro"}</span>
  </button>;
}
