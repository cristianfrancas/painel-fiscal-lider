import type { Metadata } from "next";
import { ThemeToggle } from "@/components/theme-toggle";
import "./globals.css";

export const metadata: Metadata = {
  title: "Painel | Líder",
  applicationName: "Painel Líder",
  description: "Acesse o painel de gestão fiscal e comercial da Líder.",
  metadataBase: new URL("https://painel-lider-drywall-2026.cristian-silva808424.chatgpt.site"),
  openGraph: {
    type: "website",
    title: "Painel Líder",
    description: "Acesse o painel de gestão fiscal e comercial da Líder.",
    images: [{ url: "/lider-logo.png", width: 1024, height: 576, alt: "Líder Construção a seco" }],
  },
  twitter: {
    card: "summary",
    title: "Painel Líder",
    description: "Acesse o painel de gestão fiscal e comercial da Líder.",
    images: ["/lider-logo.png"],
  },
  icons: {
    icon: "/favicon.svg?v=2",
    shortcut: "/favicon.svg?v=2",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: `try{const saved=localStorage.getItem('lider-theme');document.documentElement.dataset.theme=saved==='light'||saved==='dark'?saved:(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}catch{document.documentElement.dataset.theme='light'}` }} /></head>
      <body className="antialiased">{children}<ThemeToggle /></body>
    </html>
  );
}
