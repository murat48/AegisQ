"use client";
import { EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { FullAddress } from "@/components/common/address";
import { ErrorCallout } from "@/components/common/states";
import { TransactionReceipt } from "@/components/tx/transaction-receipt";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAegis } from "@/features/app/aegis-context";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { contractErrors } from "@/lib/domain/policy";
import { readVault, updateVault } from "@/lib/keys/keystore";
import type { AccountState } from "@/lib/stellar/account";
import type { PaymentRequest } from "@/lib/stellar/approvals";
import { ChainError } from "@/lib/stellar/client";
import { invokeWithMlDsa, type SubmittedTx } from "@/lib/stellar/invoke";
import { createFundedTestnetKey, setPolicyOp, submitAsSource } from "@/lib/stellar/operations";
import { localSigner } from "@/lib/stellar/signer";
import { approvePrivateOp, deployGate, gateCount, gateErrors, readGate } from "@/lib/zk/gate";
import { buildTree, commitmentOf, fromHex, hexToBytes, MAX_MEMBERS, newSecret, parseCommitment, toHex32 } from "@/lib/zk/group";
import { provePrivateApproval } from "@/lib/zk/prove";
import { newId, useZkGroups, type ProtectedAccountRef, type ZkGroup } from "@/lib/store/workspace";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function gateErrorText(e: unknown): string {
  if (e instanceof ChainError && e.contractError) {
    const g = gateErrors[e.contractError];
    if (g) return `Gate #${e.contractError} ${g.name}: ${g.meaning}`;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Groups for this account whose gate is deployed. */
function useAccountGroups(accountId: string) {
  const { workspace } = useAegis();
  const [groups, setGroups] = useZkGroups(workspace);
  return { all: groups, mine: groups.filter((g) => g.accountId === accountId), setGroups };
}

function credentials() {
  try {
    return readVault().zkCredentials ?? [];
  } catch {
    return [];
  }
}

/** Gate status read from the chain, checked against what this browser expects. */
function GateCheck({ group, account, state }: { group: ZkGroup; account: ProtectedAccountRef; state: AccountState }) {
  const gate = useQuery(group.gateId ? `gate:${group.gateId}` : null, () => readGate(group.gateId!));
  if (!group.gateId) return null;
  if (gate.error) return <ErrorCallout error={gate.error} onRetry={gate.refresh} />;
  if (!gate.data) return <p className="text-xs text-muted-foreground">Reading gate…</p>;
  const root = buildTree(group.members.map((m) => fromHex(m.commitment))).root;
  const checks = [
    { ok: gate.data.wasmHash === config.roleGateWasmHash, label: "Runs the reviewed role-gate wasm" },
    { ok: gate.data.account === account.contractId, label: "Approves for this account" },
    { ok: gate.data.root === root, label: "On-chain root matches the member list" },
    { ok: gate.data.threshold === group.threshold, label: `Threshold ${gate.data.threshold} of ${group.members.length}` },
    { ok: state.policy.approvers.includes(group.gateId), label: `Listed as an approver in policy v${state.policy.version}` },
  ];
  return (
    <ul className="space-y-0.5 text-xs" data-testid="gate-checks">
      {checks.map((c) => (
        <li key={c.label} className={c.ok ? "text-success" : "text-warning"}>
          {c.ok ? "✓" : "✗"} {c.label}
        </li>
      ))}
    </ul>
  );
}

export function PrivateGroupPanel({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { vault, feePayer, seedFor, accountState, addLog } = useAegis();
  const { all, mine, setGroups } = useAccountGroups(account.contractId);
  const [form, setForm] = useState({ label: "Payments group", threshold: "1", commitments: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<SubmittedTx | null>(null);
  const [, setCredTick] = useState(0);
  const seed = seedFor(account.contractId);
  const creds = vault.unlocked ? credentials() : [];

  const lines = form.commitments
    .split(/[\s,]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = lines.map(parseCommitment);
  const badLine = parsed.findIndex((p) => !p.ok);
  const values = parsed.flatMap((p) => (p.ok ? [p.value] : []));
  const dup = new Set(values).size !== values.length;
  const threshold = Number(form.threshold);
  const formError =
    badLine >= 0
      ? `Line ${badLine + 1}: ${(parsed[badLine] as { error: string }).error}`
      : dup
        ? "Each commitment can be listed once"
        : values.length > MAX_MEMBERS
          ? `At most ${MAX_MEMBERS} members`
          : values.length > 0 && (!Number.isInteger(threshold) || threshold < 1 || threshold > values.length)
            ? `Threshold must be between 1 and ${values.length}`
            : null;
  const root = values.length > 0 && !formError ? buildTree(values).root : null;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setTx(null);
    try {
      await fn();
    } catch (e) {
      setError(gateErrorText(e));
    } finally {
      setBusy(null);
    }
  }

  const createCredential = () =>
    run("cred", async () => {
      const secret = newSecret();
      const commitment = toHex32(commitmentOf(secret));
      await updateVault((d) => ({
        ...d,
        zkCredentials: [...(d.zkCredentials ?? []), { label: `Member credential ${(d.zkCredentials?.length ?? 0) + 1}`, secret: toHex32(secret), commitment }],
      }));
      setCredTick((t) => t + 1);
    });

  const deploy = () =>
    run("deploy", async () => {
      const fp = feePayer();
      if (!fp) throw new Error("No fee payer in this browser.");
      if (!root) throw new Error("Fix the member list first.");
      if (config.roleGateWasmHash === "PENDING") throw new Error("The role-gate wasm hash is not configured.");
      const { gateId, tx } = await deployGate({ feePayer: fp, account: account.contractId, root, threshold });
      const g: ZkGroup = {
        id: newId(),
        accountId: account.contractId,
        label: form.label.trim() || "Private group",
        threshold,
        members: values.map((v, i) => ({ label: creds.find((c) => c.commitment === toHex32(v))?.label ?? `Member ${i + 1}`, commitment: toHex32(v) })),
        gateId,
        deployTx: tx.hash,
        createdAt: new Date().toISOString(),
      };
      setGroups([...all, g]);
      setTx(tx);
      addLog({ kind: "zk", accountId: account.contractId, txHash: tx.hash, note: `gate ${short(gateId)} deployed (${threshold} of ${values.length})` });
      setForm({ ...form, commitments: "" });
    });

  const addToPolicy = (g: ZkGroup) =>
    run(`policy:${g.id}`, async () => {
      const fp = feePayer();
      if (!fp || !seed) throw new Error("The ML-DSA key or fee payer is not available in this browser.");
      const p = state.policy;
      const next = { ...p, version: p.version + 1, approvers: [...p.approvers.filter((a) => a !== g.gateId), g.gateId!], approvalThreshold: Math.max(p.approvalThreshold, 1) };
      const out = await invokeWithMlDsa({ feePayer: fp, accountId: account.contractId, seedHex: seed, op: setPolicyOp(account.contractId, next, state.codeVersion) });
      if (out.kind === "preflight_rejected") {
        throw new Error(out.contractError ? `${contractErrors[out.contractError]?.name}: ${contractErrors[out.contractError]?.meaning}` : out.error);
      }
      setTx(out.tx);
      if (out.kind === "confirmed") addLog({ kind: "policy_publish", accountId: account.contractId, txHash: out.tx.hash, note: `v${next.version} (gate ${short(g.gateId!)} added)` });
      accountState.refresh();
    });

  return (
    <Card data-testid="private-group-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <EyeOff className="size-4" aria-hidden /> Private approver group
        </CardTitle>
        <CardDescription>
          A role gate (Groth16 on BN254, verified on-chain) lets any k members of a group approve without revealing which members they are. The gate
          is one approver in the policy; the owner still executes with ML-DSA and every account rule still applies.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {state.codeVersion < 2 && <p className="text-warning">This account&apos;s code has no approval manager; a gate cannot approve for it.</p>}
        {mine.map((g) => (
          <div key={g.id} className="space-y-2 rounded-lg border p-3" data-gate-id={g.gateId}>
            <p className="font-medium">
              {g.label} · {g.threshold} of {g.members.length}
            </p>
            {g.gateId && <FullAddress value={g.gateId} />}
            <GateCheck group={g} account={account} state={state} />
            {g.gateId && !state.policy.approvers.includes(g.gateId) && (
              <Button size="sm" variant="outline" disabled={busy !== null || !seed} onClick={() => addToPolicy(g)}>
                {busy === `policy:${g.id}` ? "Signing policy…" : `Add gate to policy v${state.policy.version + 1} (ML-DSA)`}
              </Button>
            )}
          </div>
        ))}

        <div className="space-y-2 rounded-lg border border-dashed p-3">
          <p className="flex items-center gap-1 font-medium">
            <KeyRound className="size-3.5" aria-hidden /> Member credentials in this browser
          </p>
          <p className="text-xs text-muted-foreground">
            The secret stays in the encrypted vault; only the commitment is shared with the group. Testnet demo: in real use each member creates
            their own credential.
          </p>
          {!vault.unlocked ? (
            <p className="text-xs text-muted-foreground">Unlock the vault to create or use credentials.</p>
          ) : (
            <>
              <ul className="space-y-1">
                {creds.map((c) => (
                  <li key={c.commitment} className="text-xs">
                    {c.label}: <span className="font-mono break-all" data-testid="zk-commitment">{c.commitment}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={createCredential}>
                  {busy === "cred" ? "Creating…" : "Create member credential"}
                </Button>
                {creds.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, commitments: creds.map((c) => c.commitment).join("\n") })}>
                    Use these as members
                  </Button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="space-y-2">
          <p className="font-medium">New group</p>
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            <div className="space-y-1">
              <Label htmlFor="zk-label">Name</Label>
              <Input id="zk-label" maxLength={40} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="zk-threshold">Needed</Label>
              <Input id="zk-threshold" inputMode="numeric" value={form.threshold} onChange={(e) => setForm({ ...form, threshold: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="zk-members">Member commitments (one per line, tree order)</Label>
            <Textarea id="zk-members" className="font-mono text-xs" rows={4} value={form.commitments} onChange={(e) => setForm({ ...form, commitments: e.target.value })} />
          </div>
          {formError && <p className="text-xs text-danger">{formError}</p>}
          {root !== null && (
            <p className="text-xs text-muted-foreground">
              Root <span className="font-mono break-all">{toHex32(root)}</span>
            </p>
          )}
          <Button size="sm" disabled={busy !== null || root === null || state.codeVersion < 2} onClick={deploy}>
            <ShieldCheck aria-hidden /> {busy === "deploy" ? "Deploying gate…" : "Deploy role gate"}
          </Button>
        </div>
        {error && <ErrorCallout title="Not completed" error={error} />}
        {tx && <TransactionReceipt tx={tx} />}
      </CardContent>
    </Card>
  );
}

/** "Approve privately" for one request: proves membership in the browser, then submits to the gate. */
export function PrivateApprove({ account, request, onDone }: { account: ProtectedAccountRef; request: PaymentRequest; onDone: () => void }) {
  const { vault, feePayer, addLog } = useAegis();
  const { mine } = useAccountGroups(account.contractId);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ tx?: SubmittedTx; error?: string; note?: string } | null>(null);
  /** Submit each proof from a new Friendbot-funded key, so the fee payer does not link approvals to a member. */
  const [oneTime, setOneTime] = useState(true);
  const creds = vault.unlocked ? credentials() : [];
  const options = mine.flatMap((g) =>
    g.gateId
      ? creds.flatMap((c) => {
          const index = g.members.findIndex((m) => m.commitment === c.commitment);
          return index >= 0 ? [{ g, c, index }] : [];
        })
      : [],
  );
  const counts = useQuery(
    mine.some((g) => g.gateId) ? `gate-count:${request.intentHashHex}:${mine.map((g) => g.gateId).join(",")}` : null,
    async () => Object.fromEntries(await Promise.all(mine.filter((g) => g.gateId).map(async (g) => [g.gateId!, await gateCount(g.gateId!, request.intentHashHex)] as const))),
  );
  if (mine.length === 0) return null;

  async function approve(o: (typeof options)[number]) {
    setBusy(`${o.g.id}:${o.c.commitment}`);
    setResult(null);
    try {
      const fp = feePayer();
      if (!fp && !oneTime) throw new Error("No fee payer in this browser.");
      const gate = await readGate(o.g.gateId!);
      if (gate.wasmHash !== config.roleGateWasmHash || gate.account !== account.contractId) throw new Error("The gate on-chain is not the reviewed gate for this account.");
      const p = await provePrivateApproval({
        secret: fromHex(o.c.secret),
        index: o.index,
        commitments: o.g.members.map((m) => fromHex(m.commitment)),
        intentHash: hexToBytes(request.intentHashHex),
        expectedRoot: gate.root,
      });
      // A fresh key per proof: it has no history, so the submission does not point at a member or a session.
      const submitter = oneTime ? localSigner(await createFundedTestnetKey(), "One-time key") : fp!;
      const tx = await submitAsSource(submitter, approvePrivateOp(o.g.gateId!, request.id, request.intentHashHex, p.nullifier, p.proof), undefined, o.g.gateId!);
      setResult({
        tx,
        note: `Proof generated in ${(p.ms / 1000).toFixed(1)} s and verified locally; nullifier ${toHex32(p.nullifier).slice(0, 12)}…; submitted by ${oneTime ? "a one-time key" : "your fee payer"} ${short(submitter.publicKey)}`,
      });
      addLog({ kind: "zk", accountId: account.contractId, txHash: tx.hash, note: `request #${request.id} via gate ${short(o.g.gateId!)}` });
    } catch (e) {
      setResult({ error: gateErrorText(e) });
    } finally {
      setBusy(null);
      counts.refresh();
      onDone();
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3" data-testid="private-approve">
      {mine
        .filter((g) => g.gateId)
        .map((g) => (
          <p key={g.id} className="text-xs text-muted-foreground">
            <EyeOff className="mr-1 inline size-3.5" aria-hidden />
            {g.label}: <span data-testid="gate-count">{counts.data?.[g.gateId!] ?? "…"}</span> of {g.threshold} private approvals
          </p>
        ))}
      {options.length === 0 ? (
        <p className="text-xs text-muted-foreground">No member credential of these groups in this browser{vault.unlocked ? "" : " (vault locked)"}.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {options.map((o) => (
            <Button
              key={`${o.g.id}:${o.c.commitment}`}
              size="sm"
              variant="outline"
              disabled={busy !== null || (counts.data?.[o.g.gateId!] ?? 0) >= o.g.threshold}
              onClick={() => approve(o)}
            >
              <EyeOff aria-hidden /> {busy === `${o.g.id}:${o.c.commitment}` ? "Proving and submitting…" : `Approve privately (${o.c.label})`}
            </Button>
          ))}
        </div>
      )}
      <label className="flex items-start gap-2 text-xs">
        <Checkbox checked={oneTime} onCheckedChange={(c) => setOneTime(c === true)} aria-label="Submit from a one-time key" />
        <span>
          Submit from a one-time key (new Friendbot-funded Testnet account per proof). The proof hides which member approved; a one-time submitter
          keeps the fee payer from linking approvals. Timing and the Friendbot request (your IP) are still observable.
        </span>
      </label>
      {result?.note && <p className="text-xs text-success">{result.note}</p>}
      {result?.error && <ErrorCallout title="Not approved" error={result.error} />}
      {result?.tx && <TransactionReceipt tx={result.tx} />}
    </div>
  );
}
