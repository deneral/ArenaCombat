import type { Metadata, Viewport } from "next";
import "@fontsource/cinzel/latin-700.css";
import "@fontsource/cinzel/latin-900.css";
import "@fontsource/crimson-text/latin-400.css";
import "@fontsource/crimson-text/latin-400-italic.css";
import "@fontsource/crimson-text/latin-600.css";
import "@fontsource/crimson-text/latin-700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Arena Combat Prototype",
  description: "Third-person arena combat prototype: dodge, perfect dodges, ailments, elements, skills and a gear hub.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
