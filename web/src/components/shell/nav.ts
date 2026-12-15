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
} from "lucide-react";

export const navItems = [
  { href: "/app", label: "Dashboard", icon: LayoutDashboard, mobile: true },
  { href: "/app/wallet", label: "Wallet", icon: Wallet, mobile: true },
  { href: "/app/scanner", label: "Scan & send", icon: ScanSearch, mobile: true },
  { href: "/app/policies", label: "Policies", icon: SlidersHorizontal },
  { href: "/app/approvals", label: "Approvals", icon: ClipboardCheck },
  { href: "/app/security", label: "Security center", icon: ShieldAlert, mobile: true },
  { href: "/app/account-security", label: "Account security", icon: KeyRound },
  { href: "/app/escrow", label: "Protected payments", icon: Handshake },
  { href: "/app/team", label: "Team", icon: Users },
  { href: "/app/activity", label: "Activity", icon: History },
  { href: "/app/settings", label: "Settings", icon: Settings },
] as const;
