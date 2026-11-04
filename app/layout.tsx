import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DailyPour — v1 POC",
  description: "Random vessel + liquid per refresh. Pour to the line with slosh and inertia."
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen text-stone-900 antialiased">{children}</body>
    </html>
  );
}
