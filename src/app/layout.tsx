import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "EMS · Expense Monitoring System",
  description: "Personal expense and income tracker",
  applicationName: "EMS",
  appleWebApp: { capable: true, title: "EMS", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

// viewportFit "cover" lets the header and bottom bar sit right on a phone with a notch.
export const viewport: Viewport = { themeColor: "#48151f", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
