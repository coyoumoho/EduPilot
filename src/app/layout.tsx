import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans, Cairo, IBM_Plex_Sans_Arabic } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import "./globals.css";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { getLang, getDict } from "@/lib/i18n";
import { getSettings } from "@/lib/settings";
import { LangProvider } from "@/components/providers/lang-provider";
import { AppProvider } from "@/components/providers/app-provider";
import { Toaster } from "@/components/ui/toaster";
import { ServiceWorkerRegister } from "@/components/providers/sw-register";

const inter = Inter({ subsets: ["latin"], variable: "--font-latin-sans", display: "swap" });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-latin-display", display: "swap" });
const cairo = Cairo({ subsets: ["arabic", "latin"], variable: "--font-arabic-sans", display: "swap" });
const plexArabic = IBM_Plex_Sans_Arabic({
  weight: ["400", "500", "600", "700"],
  subsets: ["arabic", "latin"],
  variable: "--font-arabic-plex",
  display: "swap",
});

export const metadata: Metadata = {
  title: "EduPilot — Smart School Management",
  description: "School management system for private schools: administration, teachers and parents.",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#12263d",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // This app is session-driven (auth cookie on every request): opt out of prerendering.
  await connection();
  // Tenant scoping: signed-in visitors get their school's branding/defaults;
  // anonymous routes (login, setup, activate) keep the platform default (school 1).
  const user = await auth();
  const SID = user ? schoolIdOf(user) : 1;
  const settings = getSettings(SID);
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value ?? settings.default_lang);
  const dict = getDict(lang);
  const dir = lang === "ar" ? "rtl" : "ltr";

  return (
    <html lang={lang} dir={dir} suppressHydrationWarning>
      <body className={`${inter.variable} ${jakarta.variable} ${cairo.variable} ${plexArabic.variable}`}>
        <LangProvider lang={lang} dictionary={dict} currency={settings.currency} currencySymbol={settings.currency_symbol}>
          <AppProvider>
            {children}
            <Toaster />
            <ServiceWorkerRegister />
          </AppProvider>
        </LangProvider>
      </body>
    </html>
  );
}
