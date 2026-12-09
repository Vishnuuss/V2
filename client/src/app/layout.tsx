import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AISORIGIN — Indian AI Voice Agency & Sarvam Samvaad Console",
  description:
    "Multi-tenant Telugu & Indic AI Voice Calling Dashboard powered by Sarvam Samvaad and Supabase.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F3ECEE] text-[#2B1D21] antialiased">
        {children}
      </body>
    </html>
  );
}
