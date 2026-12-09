import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AISORIGIN Owner Console — Credits, Clients & Voice Cloud",
  description:
    "Private owner administration portal for AISORIGIN client management, manual UPI credit ledger (18% GST), and two-way Sarvam agent controls.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F4EFF0] text-[#24161A] antialiased">
        {children}
      </body>
    </html>
  );
}
