"use client";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAegis } from "@/features/app/aegis-context";
import { shortAddress } from "@/lib/domain/address";
import { cn } from "@/lib/utils";

export function AccountSwitcher() {
  const { accounts, selected, selectAccount, workspace, setWorkspace, hydrated } = useAegis();
  const router = useRouter();
  if (!hydrated) return <div className="h-8 w-full max-w-44 rounded-lg bg-muted" aria-hidden />;
  if (accounts.length === 0) {
    return (
      <Link href="/onboarding" className={cn(buttonVariants({ size: "sm" }), "max-w-full")}>
        <Plus aria-hidden /> <span className="truncate">Set up<span className="hidden sm:inline"> protected account</span></span>
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full max-w-[14rem] justify-between")}>
        <span className="min-w-0 truncate">
          <span className="hidden text-muted-foreground capitalize sm:inline">{workspace} · </span>
          {selected?.label ?? "Select account"}
        </span>
        <ChevronsUpDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspace</DropdownMenuLabel>
          {(["personal", "business"] as const).map((w) => (
            <DropdownMenuItem key={w} onClick={() => setWorkspace(w)}>
              {workspace === w ? <Check aria-hidden /> : <span className="size-4" />}
              <span className="capitalize">{w}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Protected accounts</DropdownMenuLabel>
          {accounts.map((a) => (
            <DropdownMenuItem key={a.contractId} onClick={() => selectAccount(a.contractId)}>
              {selected?.contractId === a.contractId ? <Check aria-hidden /> : <span className="size-4" />}
              <span className="min-w-0">
                <span className="block truncate">{a.label}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {shortAddress(a.contractId)} {a.watchOnly && "· watch-only"}
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => router.push("/onboarding")}>
          <Plus aria-hidden /> Add or create account
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
