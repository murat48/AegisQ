"use client";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/common/states";
import { NotIntegrated } from "@/components/integration/integration-health";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAegis } from "@/features/app/aegis-context";
import { checkAddress } from "@/lib/domain/address";
import { newId, useTeam, type TeamMember } from "@/lib/store/workspace";

export function Team() {
  const { workspace, setWorkspace } = useAegis();
  const [members, setMembers] = useTeam(workspace);
  const [form, setForm] = useState<{ name: string; role: TeamMember["role"]; address: string }>({ name: "", role: "initiator", address: "" });
  if (workspace !== "business") {
    return (
      <EmptyState
        title="Team settings belong to the Business workspace"
        action={
          <Button variant="outline" onClick={() => setWorkspace("business")}>
            Switch to Business
          </Button>
        }
      >
        Personal and Business state are kept separate in this browser.
      </EmptyState>
    );
  }
  const addr = form.address.trim() ? checkAddress(form.address) : null;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Members and roles</CardTitle>
          <CardDescription>
            A directory kept in this browser. The only roles the contract enforces are the ML-DSA key holder (initiates and executes) and the
            approver addresses listed in the active policy, which you set on the Policies page. Roles here are labels; hiding a button would not
            be a permission.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="grid gap-2 md:grid-cols-[1fr_10rem_1fr_auto] md:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (!form.name.trim() || (addr && !addr.ok)) return;
              setMembers([...members, { id: newId(), name: form.name.trim(), role: form.role, address: addr?.ok ? addr.address : undefined, addedAt: new Date().toISOString() }]);
              setForm({ name: "", role: "initiator", address: "" });
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="m-name">Name</Label>
              <Input id="m-name" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="m-role">Role</Label>
              <select id="m-role" className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as TeamMember["role"] })}>
                <option value="initiator">Initiator</option>
                <option value="approver">Approver</option>
                <option value="owner">Owner</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="m-addr">Stellar address (optional)</Label>
              <Input id="m-addr" className="font-mono" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <Button type="submit" disabled={!form.name.trim() || (addr !== null && !addr.ok)}>
              Add
            </Button>
          </form>
          {addr && !addr.ok && <p className="text-xs text-danger">{addr.error}</p>}
          {members.length === 0 ? (
            <EmptyState title="No members recorded" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Address</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell>{m.name}</TableCell>
                      <TableCell className="capitalize">{m.role}</TableCell>
                      <TableCell className="font-mono text-xs">{m.address ?? "—"}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => setMembers(members.filter((x) => x.id !== m.id))}>
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <NotIntegrated id="cavos">Invitations need Cavos accounts for members; until then there is no invite flow.</NotIntegrated>
      <Card>
        <CardHeader>
          <CardTitle>Private approver groups</CardTitle>
          <CardDescription>
            Members can approve as “k of the payments group” without revealing who they are: each member keeps a ZK credential, and a role gate
            contract verifies their Groth16 proof on-chain before approving. Set up groups and approve privately on{" "}
            <Link className="underline" href="/app/approvals">
              Approvals
            </Link>
            .
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
