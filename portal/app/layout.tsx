import type { Metadata } from "next";
import { Noto_Sans_Devanagari, Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import { UserProvider } from "../lib/user";
import "./globals.css";
import { Shell } from "./shell";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans" });
const figures = Space_Grotesk({ subsets: ["latin"], variable: "--font-figures" });
const hindi = Noto_Sans_Devanagari({ subsets: ["devanagari"], variable: "--font-hindi", preload: false });

export const metadata: Metadata = {
  title: "Sales Agent portal (local)",
  description: "The sales team's working day, leads and system health. Local development only.",
};

// Runs before the first paint, so a saved or system dark theme does not flash white.
const THEME_SCRIPT = `(function(){var t;try{t=localStorage.getItem("salesagent.theme")}catch(e){}
if(!t)t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
document.documentElement.dataset.theme=t})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning
      className={`${sans.variable} ${figures.variable} ${hindi.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body><UserProvider><Shell>{children}</Shell></UserProvider></body>
    </html>
  );
}
