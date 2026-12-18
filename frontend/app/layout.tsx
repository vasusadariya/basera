import "@fontsource/mukta/400.css";
import "@fontsource/mukta/500.css";
import "@fontsource/mukta/600.css";
import "@fontsource/mukta/700.css";
import "@fontsource/mukta/devanagari-700.css";
import type { Metadata, Viewport } from "next";
import Nav from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Basera — a bed for tonight",
  description: "Night-shelter dispatch for cold-wave nights in Delhi: report someone sleeping out, and Basera locks a shelter bed and sends a volunteer.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0e1626" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main>{children}</main>
        <footer className="foot">
          <span>Basera runs on AWS: Amplify, API Gateway, Lambda, DynamoDB, EventBridge Scheduler, Amazon Location Service, and Strands Agents.</span>
          <span>Shelters and volunteers shown are demo data.</span>
        </footer>
      </body>
    </html>
  );
}
