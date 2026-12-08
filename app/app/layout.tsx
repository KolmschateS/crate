import type { Metadata } from "next";
import { Jost, Public_Sans } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { AppShell } from "@/components/app-shell";
import { JobsProvider } from "@/components/jobs";
import { PlayerProvider } from "@/components/player";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const jost = Jost({ variable: "--font-jost", subsets: ["latin"], weight: ["400", "500", "600"] });
const publicSans = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"] });

export const metadata: Metadata = { title: "Crate", description: "Check, approve and browse your DJ music." };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${jost.variable} ${publicSans.variable} antialiased`}>
      <body>
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} disableTransitionOnChange>
          <TooltipProvider>
            <JobsProvider>
              <PlayerProvider>
                <AppShell>{children}</AppShell>
              </PlayerProvider>
              <Toaster position="bottom-right" duration={2500} offset={{ bottom: 96 }} mobileOffset={{ bottom: 128 }} />
            </JobsProvider>
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
