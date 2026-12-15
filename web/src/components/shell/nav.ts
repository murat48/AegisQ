import {
  ClipboardCheck,
  Handshake,
  History,
  KeyRound,
  LayoutDashboard,
  ScanSearch,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown in the mobile bottom bar. */
  mobile?: boolean;
  /** One line on what the page is for (tooltip). */
  hint: string;
}

/** Sidebar sections, in the order a new user needs them. */
export const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Start here",
    items: [
      { href: "/app", label: "Dashboard", icon: LayoutDashboard, mobile: true, hint: "Status and a getting-started guide" },
      { href: "/app/wallet", label: "Wallet", icon: Wallet, mobile: true, hint: "Balances, fund, receive" },
      { href: "/app/scanner", label: "Scan & send", icon: ScanSearch, mobile: true, hint: "Check a payment, then sign it" },
      { href: "/app/activity", label: "Activity", icon: History, hint: "What happened, with ledger links" },
    ],
  },
  {
    label: "Protection",
    items: [
      { href: "/app/policies", label: "Policies", icon: SlidersHorizontal, hint: "Limits and allowed assets" },
      { href: "/app/security", label: "Security center", icon: ShieldAlert, mobile: true, hint: "Blocklist, trusted list, freeze" },
      { href: "/app/account-security", label: "Account security", icon: KeyRound, hint: "Keys and recovery" },
    ],
  },
  {
    label: "Advanced",
    items: [
      { href: "/app/approvals", label: "Approvals", icon: ClipboardCheck, hint: "Large payments need approvers" },
      { href: "/app/escrow", label: "Protected payments", icon: Handshake, hint: "USDC escrow, paid on delivery" },
      { href: "/app/team", label: "Team", icon: Users, hint: "Approvers and anonymous groups" },
      { href: "/app/settings", label: "Settings", icon: Settings, hint: "Network, integrations, data" },
    ],
  },
];

export const navItems: NavItem[] = navGroups.flatMap((g) => g.items);
