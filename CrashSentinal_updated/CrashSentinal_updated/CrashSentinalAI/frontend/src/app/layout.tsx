import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { PersistentBanner } from "@/components/PersistentBanner";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "CrashSentinelAI — Autonomous Accident Investigation & Insurance Forensics",
  description:
    "Forensic AI investigation command center. Synthetic / public-sample data. A human makes every claim decision.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="bg-light-surface text-light-on-surface font-body antialiased min-h-screen flex flex-col overflow-x-hidden">
        <PersistentBanner />
        <AppShell>{children}</AppShell>
        <SiteFooter />
      </body>
    </html>
  );
}
