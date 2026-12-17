import type { Metadata, Viewport } from "next";
import Nav from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Basera — night-shelter dispatch",
  description: "Get people sleeping out in a cold wave into a shelter bed tonight.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b1020" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main>{children}</main>
        <footer className="foot">
          Basera · built on AWS (Lambda, API Gateway, DynamoDB, EventBridge Scheduler, Bedrock via Strands Agents, Amplify) ·
          demo data only
        </footer>
      </body>
    </html>
  );
}
