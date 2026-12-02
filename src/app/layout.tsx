import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ConfirmDialogHost } from "@/components/ui/confirm-dialog";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: "#09090B",
};

export const metadata: Metadata = {
  title: "PixelForge AI",
  description:
    "Pixel art studio: layers, frames and clips with multi-layer editing, onion skin, part-based motion composer, AI sprite generation, and an MCP agent console.",
  keywords: ["PixelForge AI", "pixel art", "sprite editor", "animation", "motion presets", "AI sprite generation", "sprite sheet", "GIF export"],
  authors: [{ name: "PixelForge AI" }],
  manifest: "/site.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "PixelForge AI",
    description: "Pixel art studio with layers, onion skin, motion composer, AI generation and an agent console",
    siteName: "PixelForge AI",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "PixelForge AI",
    description: "Pixel art studio with layers, onion skin, motion composer, AI generation and an agent console",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
        <ConfirmDialogHost />
      </body>
    </html>
  );
}
