import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cancelamentos | Líder",
  description: "Painel de cancelamentos por mês e filial.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body className="antialiased">{children}</body>
    </html>
  );
}
