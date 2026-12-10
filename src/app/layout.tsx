import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { DisclaimerBanner } from "@/components/DisclaimerBanner";
import { CommandHeader } from "@/components/CommandHeader";
import { AppFooter } from "@/components/AppFooter";
import { ReportsProvider } from "@/components/ReportsProvider";

export const metadata: Metadata = {
  title: "CrisisSense — AI Emergency Triage Command Center",
  description:
    "Decision-support prototype for multilingual disaster message triage with zero-hallucination guardrails and human verification.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-page text-ink antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-on-brand focus:outline-2 focus:outline-offset-2 focus:outline-[var(--text-primary)]"
        >
          Skip to main content
        </a>
        <DisclaimerBanner />
        <ReportsProvider>
          <CommandHeader />
          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8"
          >
            {children}
          </main>
          <AppFooter />
        </ReportsProvider>
      </body>
    </html>
  );
}
