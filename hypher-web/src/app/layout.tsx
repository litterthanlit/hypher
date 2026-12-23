import type { Metadata } from "next";
import { Archivo_Narrow, Geist, Geist_Mono, Inter, Michroma } from "next/font/google";
import "./globals.css";
import "sonner/dist/styles.css";
import { ClerkProvider } from "@clerk/nextjs";
import { Toaster } from "sonner";
import { ConvexProviderWrapper } from "@/components/ConvexProvider";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});

/**
 * Signed-in app text: Inter with its optical-size axis, so display sizes get the tighter display cut.
 * Not preloaded: marketing pages never use it, so only the app pages that do download it.
 */
const inter = Inter({
  subsets: ["latin"],
  axes: ["opsz"],
  variable: "--font-inter",
  display: "swap",
  preload: false,
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

/** Logo / wordmark: wide geometric sans (reference brand lockup) */
const hypherWordmark = Michroma({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-hypher-wordmark",
  display: "swap",
});

/** Display / compressed headlines (brand: FK Grotesk Neue Compressed → Archivo Narrow) */
const hypherDisplay = Archivo_Narrow({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  variable: "--font-hypher-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Hypher — Your agents check each other’s work.",
    template: "%s — Hypher",
  },
  description:
    "We’re building it now. Today, Hypher carries your decisions between Claude Code and Codex. It doesn’t take your code.",
  icons: {
    icon: "/hypher-logo.svg",
  },
  openGraph: {
    images: [{ url: "/hypher-logo.svg", width: 446, height: 94, alt: "hypher" }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const clerkPublishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();
  const app = (
    <ConvexProviderWrapper>
      {children}
      <Toaster richColors position="top-center" />
    </ConvexProviderWrapper>
  );

  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${geist.variable} ${geistMono.variable} ${inter.variable} ${hypherWordmark.variable} ${hypherDisplay.variable}`}
    >
      <body>
        {clerkPublishableKey ? <ClerkProvider>{app}</ClerkProvider> : app}
      </body>
    </html>
  );
}
