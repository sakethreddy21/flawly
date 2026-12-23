import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PRODUCT } from "@flawly/core/product";
import "@fontsource-variable/schibsted-grotesk";
import "@fontsource-variable/spline-sans-mono";
import "../src/ui/styles.css";
import { AppShell } from "../src/ui/app-shell.tsx";

export const metadata: Metadata = {
  title: PRODUCT.name,
  description: PRODUCT.tagline,
  icons: { icon: "/icon.svg" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
