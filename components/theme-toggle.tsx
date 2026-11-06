"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("lider-theme", next);
    setTheme(next);
  }

  return <button className="theme-toggle" type="button" onClick={toggle}
    aria-label={theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro"}
    title={theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro"}>
    {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    <span>{theme === "dark" ? "Modo claro" : "Modo escuro"}</span>
  </button>;
}
