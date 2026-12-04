import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { ErrorReporter } from "@/components/error-reporter";
import { ServiceWorker } from "@/components/service-worker";
import "./globals.css";

export const metadata: Metadata = {
  title: "Trainersapp Tafeltennis",
  description: "Trainingen voorbereiden, aanwezigheid en beoordelingen voor tafeltennistrainers",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Trainersapp" },
};

export const viewport: Viewport = {
  themeColor: "#0f766e",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  return (
    <html lang={locale} className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-slate-50 text-slate-900">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
        <ErrorReporter />
        <ServiceWorker />
      </body>
    </html>
  );
}
