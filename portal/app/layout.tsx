import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sales agent portal (local)",
  description: "Read-only view of conversations, orders and system health. Local development only.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
