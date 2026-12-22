import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { APP_NAME } from "@/components/app-logo";
import { ErrorReporter } from "@/components/error-reporter";
import { ServiceWorker } from "@/components/service-worker";
import { pickMessages } from "@/i18n/client-messages";
import "./globals.css";

export const metadata: Metadata = {
  title: APP_NAME,
  description: "Trainingen voorbereiden, aanwezigheid en beoordelingen voor tafeltennistrainers",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: APP_NAME },
};

export const viewport: Viewport = {
  themeColor: "#eef1f5",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <html lang={locale} className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-canvas text-slate-900 print:bg-white">
        <NextIntlClientProvider messages={pickMessages(messages)}>{children}</NextIntlClientProvider>
        <ErrorReporter />
        <ServiceWorker />
      </body>
    </html>
  );
}
