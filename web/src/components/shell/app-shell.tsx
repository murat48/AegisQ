"use client";
import { Bell, ChevronsLeft, ChevronsRight, Lock, LockOpen, Menu, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useState, type ReactNode } from "react";
import { Wordmark, LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useAegis } from "@/features/app/aegis-context";
import { lockVault } from "@/lib/keys/keystore";
import { usePersistent } from "@/lib/store/persistent";
import { cn } from "@/lib/utils";
import { AccountSwitcher } from "./account-switcher";
import { navGroups, navItems } from "./nav";
import { NetworkIndicator } from "./network-indicator";
import { UnlockForm } from "./unlock-form";

function NavLinks({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="space-y-3">
      {navGroups.map((group) => (
      <div key={group.label}>
      <p className={cn("mb-1 px-3 text-[0.7rem] font-medium tracking-wide text-muted-foreground/80 uppercase", collapsed && "sr-only")}>{group.label}</p>
      <ul className="space-y-0.5">
        {group.items.map((item) => {
          const active = item.href === "/app" ? path === "/app" : path.startsWith(item.href);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                title={collapsed ? `${item.label}: ${item.hint}` : item.hint}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active && "bg-muted font-medium text-foreground",
                  collapsed && "justify-center px-0",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className={cn(collapsed && "sr-only")}>{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      </div>
      ))}
    </nav>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme !== "light";
  return (
    <Button variant="ghost" size="icon-sm" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </Button>
  );
}

function VaultMenu() {
  const { vault } = useAegis();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!vault.hydrated || !vault.exists) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted"
          aria-label={vault.unlocked ? "Key vault unlocked" : "Key vault locked"}
        >
          {vault.unlocked ? <LockOpen className="size-4 text-warning" aria-hidden /> : <Lock className="size-4" aria-hidden />}
          <span className="hidden md:inline">{vault.unlocked ? "Keys unlocked" : "Keys locked"}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Local key vault</DropdownMenuLabel>
            {vault.unlocked ? (
              <DropdownMenuItem onClick={() => lockVault()}>
                <Lock aria-hidden /> Lock now
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => setOpen(true)}>
                <LockOpen aria-hidden /> Unlock to sign
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => router.push("/app/account-security")}>Key and recovery details</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unlock key vault</DialogTitle>
          </DialogHeader>
          <UnlockForm onUnlocked={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Notifications() {
  const { log, hydrated } = useAegis();
  const router = useRouter();
  const alerts = hydrated ? log.filter((l) => l.kind === "preflight_block" || l.kind === "onchain_rejection").slice(0, 5) : [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="relative inline-flex size-7 items-center justify-center rounded-md hover:bg-muted" aria-label={`Notifications (${alerts.length})`}>
        <Bell className="size-4" aria-hidden />
        {alerts.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 rounded-full bg-danger px-1 text-[0.6rem] font-bold text-background">{alerts.length}</span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Recent blocks (recorded in this browser)</DropdownMenuLabel>
          {alerts.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No blocked attempts yet.</p>}
          {alerts.map((a) => (
            <DropdownMenuItem key={a.id} onClick={() => router.push("/app/activity")}>
              <span className="text-sm">
                {a.kind === "onchain_rejection" ? "Rejected on-chain" : "Blocked before submission"}
                {a.recipient && <span className="block font-mono text-xs text-muted-foreground">{a.recipient.slice(0, 8)}…{a.recipient.slice(-6)}</span>}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = usePersistent<boolean>("aegisq:nav-collapsed", false);
  const [drawer, setDrawer] = useState(false);
  const path = usePathname();
  return (
    <div className="flex min-h-screen">
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-sidebar p-3 lg:flex",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <Link href="/" className="mb-4 flex shrink-0 items-center gap-2 px-2 pt-1" aria-label="AegisQ home">
          {collapsed ? <LogoMark /> : <Wordmark />}
        </Link>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          <NavLinks collapsed={collapsed} />
        </div>
        <div className="shrink-0 border-t pt-2">
          <Button variant="ghost" size="sm" className="w-full" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}>
            {collapsed ? <ChevronsRight aria-hidden /> : <><ChevronsLeft aria-hidden /> Collapse</>}
          </Button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-5">
          <Sheet open={drawer} onOpenChange={setDrawer}>
            <SheetTrigger className="inline-flex size-8 items-center justify-center rounded-md hover:bg-muted lg:hidden" aria-label="Open navigation">
              <Menu className="size-5" aria-hidden />
            </SheetTrigger>
            <SheetContent side="left" className="w-72 overflow-y-auto p-4">
              <SheetHeader className="p-0">
                <SheetTitle>
                  <Wordmark />
                </SheetTitle>
              </SheetHeader>
              <NavLinks onNavigate={() => setDrawer(false)} />
            </SheetContent>
          </Sheet>
          <Link href="/app" className="lg:hidden" aria-label="AegisQ dashboard">
            <LogoMark />
          </Link>
          <div className="min-w-0 flex-1" data-header-slot>
            <AccountSwitcher />
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2" data-header-group>
            <NetworkIndicator />
            <Notifications />
            <VaultMenu />
            <ThemeToggle />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-24 sm:px-6 lg:pb-10">
          {children}
        </main>
        <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-background/95 backdrop-blur lg:hidden">
          {navItems
            .filter((n) => n.mobile)
            .map((n) => {
              const Icon = n.icon;
              const active = n.href === "/app" ? path === "/app" : path.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[0.7rem]", active ? "text-brand" : "text-muted-foreground")}
                >
                  <Icon className="size-5" aria-hidden />
                  {n.label}
                </Link>
              );
            })}
        </nav>
      </div>
    </div>
  );
}
