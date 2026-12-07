"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { Disc, Disc3, Heart, Inbox, Library, ListMusic, Loader2, Moon, MoreHorizontal, Orbit, Settings, ShoppingBag, Sun, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { JOB_LABEL, useJobs } from "@/components/jobs";
import { PlayerBar, usePlayer } from "@/components/player";
import { useJson } from "@/lib/client";
import { needsReview } from "@/lib/inbox";
import type { CrateState, LibraryPage } from "@/lib/types";
import { cn } from "@/lib/utils";

function useCounts() {
  const { finished } = useJobs();
  const state = useJson<CrateState>("/api/state", 5000, [finished]).data;
  const lib = useJson<LibraryPage>("/api/library?limit=0", 30000, [finished]).data;
  return {
    inbox: state ? Object.values(state.tracks).filter((t) => needsReview(t)).length : null,
    library: lib?.indexed ? lib.total : null,
  };
}

const NAV = [
  { href: "/inbox", label: "Inbox", icon: Inbox, count: "inbox" },
  { href: "/library", label: "Library", icon: Library, count: "library" },
  { href: "/tag", label: "Tag", icon: Tags, count: null },
  { href: "/spectrum", label: "Spectrum", icon: Orbit, count: null },
  { href: "/sets", label: "Sets", icon: ListMusic, count: null },
  { href: "/wantlist", label: "Wantlist", icon: Heart, count: null },
  { href: "/vinyl", label: "Vinyl", icon: Disc, count: null },
  { href: "/bandcamp", label: "Bandcamp", icon: ShoppingBag, count: null },
  { href: "/settings", label: "Settings", icon: Settings, count: null },
] as const;

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme !== "light";
  return (
    <Button variant="ghost" size="icon-sm" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setTheme(dark ? "light" : "dark")}>
      <Sun className="hidden dark:block" />
      <Moon className="dark:hidden" />
    </Button>
  );
}

function JobStatus() {
  const { jobs } = useJobs();
  const running = Object.values(jobs).filter((j) => j?.status === "running");
  if (!running.length) return <span className="text-sm text-muted-foreground max-sm:hidden">Idle</span>;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5" role="status" aria-live="polite">
      {running.map((j) => {
        const p = j!.progress;
        const pct = p && p.total ? Math.round((p.done / p.total) * 100) : null;
        return (
          <div key={j!.id} className="flex min-w-0 items-center gap-3">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
            <span className="shrink-0 text-sm font-medium">{JOB_LABEL[j!.type]}</span>
            <Progress value={pct} className="w-24 shrink-0 sm:w-40" aria-label={`${JOB_LABEL[j!.type]} progress`} />
            <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
              {p ? `${p.done}/${p.total}${p.file ? ` · ${p.file}` : ""}` : "Starting…"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// Phones show the first four sections and More; the rest open from the More sheet.
const MOBILE = NAV.slice(0, 4), MORE = NAV.slice(4);
const TAB = "flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-muted-foreground aria-[current=page]:text-foreground";

function MobileNav({ path, inbox }: { path: string; inbox: number | null }) {
  const [more, setMore] = useState(false);
  const inMore = MORE.some((n) => path.startsWith(n.href));
  return (
    <nav className="print:hidden fixed inset-x-0 bottom-0 z-40 flex border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Main">
      {MOBILE.map(({ href, label, icon: Icon, count }) => (
        <Link key={href} href={href} aria-current={path.startsWith(href) ? "page" : undefined} className={TAB}>
          <Icon className="size-5" />
          <span className="max-w-full truncate">
            {label}
            {count === "inbox" && inbox != null && inbox > 0 && <span className="tabular-nums"> · {inbox.toLocaleString()}</span>}
          </span>
        </Link>
      ))}
      <button type="button" aria-expanded={more} aria-current={inMore ? "page" : undefined} className={TAB} onClick={() => setMore(true)}>
        <MoreHorizontal className="size-5" />
        <span>More</span>
      </button>
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="gap-0 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <SheetHeader className="pb-2">
            <SheetTitle>More</SheetTitle>
          </SheetHeader>
          <nav className="flex flex-col px-2" aria-label="More">
            {MORE.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} onClick={() => setMore(false)} aria-current={path.startsWith(href) ? "page" : undefined}
                className="flex h-12 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground">
                <Icon className="size-5" />
                {label}
              </Link>
            ))}
          </nav>
        </SheetContent>
      </Sheet>
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const counts = useCounts();
  const bar = !!usePlayer().state.current;
  return (
    <div className="flex min-h-dvh">
      <aside className="print:hidden sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r bg-sidebar px-3 py-4 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Disc3 className="size-4" />
          </div>
          <span className="font-semibold tracking-tight">Crate</span>
        </div>
        <nav className="flex flex-col gap-0.5" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon, count }) => {
            const active = path.startsWith(href);
            const n = count ? counts[count] : null;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
                  active && "bg-sidebar-accent font-medium text-foreground",
                )}
              >
                <Icon className="size-4" />
                <span className="flex-1">{label}</span>
                {n != null && (
                  <span className="px-1.5 text-xs tabular-nums text-muted-foreground">
                    {n.toLocaleString()}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="print:hidden sticky top-0 z-30 bg-background/85 backdrop-blur">
          <div className="flex min-h-12 items-center gap-3 px-4 py-2 md:px-6">
            <Disc3 className="size-4 text-primary md:hidden" />
            <JobStatus />
            <div className="ml-auto">
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className={cn("min-w-0 flex-1 max-md:pb-[calc(3.5rem+env(safe-area-inset-bottom))]", bar && "md:pb-16 max-md:pb-[calc(8rem+env(safe-area-inset-bottom))]")}>
          {children}
        </main>
        <PlayerBar />
      </div>
      <MobileNav path={path} inbox={counts.inbox} />
    </div>
  );
}
