import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FrontDesk AI — Small Business Automation",
  description: "Missed-call text-back, 2-way AI SMS and Messenger/Instagram automation for small businesses.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
