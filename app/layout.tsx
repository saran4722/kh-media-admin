import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KH Media Studio — Key Admin",
  description: "Mobile admin for KH Media Studio $10 lifetime licence keys",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Inputs are 16px+, so iOS does not zoom on focus and pinch-zoom still works.
  themeColor: "#070d17",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
