"use client";
import { Keypair } from "@stellar/stellar-sdk";
import { Inbox } from "lucide-react";
import { useMemo, useState } from "react";
import { FullAddress, ShortAddress, TxHashLink } from "@/components/common/address";
import { ErrorCallout, Freshness, LoadingBlock } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAegis } from "@/features/app/aegis-context";
import { useQuery } from "@/hooks/use-query";
import { formatToken } from "@/lib/domain/assets";
import { readVault } from "@/lib/keys/keystore";
import { approveOp, getRequest } from "@/lib/stellar/approvals";
import { approverInbox, type InboxItem } from "@/lib/stellar/inbox";
import { submitAsSource } from "@/lib/stellar/operations";
import { localSigner, type TxSigner } from "@/lib/stellar/signer";
import { errorText } from "./approvals";

/**
 * Requests on any AegisQ account that wait for an approver held in this
 * browser (connected wallet, Cavos or fee key, and vault approver keys).
 * Found from the chain, so the approver needs no contract ID.
 */
export function ApproverInbox() {
  const { hydrated, feePayer, vault, accounts, addAccount, selectAccount } = useAegis();
  const vaultSnapshot = vault.unlocked ? readVault() : null;
  const identities = useMemo<TxSigner[]>(() => {
    const list: TxSigner[] = [];
    const fp = feePayer();
    if (fp) list.push(fp);
    for (const k of vaultSnapshot?.approverKeys ?? []) list.push(localSigner(Keypair.fromSecret(k.secret), k.label));
    return list.filter((s, i) => list.findIndex((o) => o.publicKey === s.publicKey) === i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feePayer, vault.unlocked, vaultSnapshot?.approverKeys?.length]);
  const mine = identities.map((i) => i.publicKey);
  const inbox = useQuery(hydrated && mine.length ? `inbox:${mine.join(",")}` : null, () => approverInbox(mine), { refreshMs: 30_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { tx?: string; error?: string }>>({});

  if (!hydrated) return null;

  async function approve(item: InboxItem, who: string) {
    const key = `${item.account}:${item.request.id}`;
    const signer = identities.find((i) => i.publicKey === who);
    if (!signer) return;
    setBusy(key);
    setResults((r) => ({ ...r, [key]: {} }));
    try {
      // Re-read and refuse if the request changed since it was listed.
      const f = await getRequest(item.account, item.request.id);
      if (!f || !f.intentVerified || f.intentHashHex !== item.request.intentHashHex) throw new Error("The request on-chain differs from what is listed. Refresh before approving.");
      const tx = await submitAsSource(signer, approveOp(item.account, f.id, signer.publicKey, f.intentHashHex), undefined, item.account);
      setResults((r) => ({ ...r, [key]: { tx: tx.hash } }));
    } catch (e) {
      setResults((r) => ({ ...r, [key]: { error: errorText(e) } }));
    } finally {
      setBusy(null);
      inbox.refresh();
    }
  }

  function open(account: string) {
    if (accounts.some((a) => a.contractId === account)) selectAccount(account);
    else addAccount({ contractId: account, label: `Approver view ${account.slice(0, 4)}…${account.slice(-4)}`, mode: "quantum", watchOnly: true });
  }

  const label = (pk: string) => identities.find((i) => i.publicKey === pk)?.label ?? `${pk.slice(0, 4)}…${pk.slice(-4)}`;

  return (
    <Card className="mb-6" data-testid="approver-inbox">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Inbox className="size-5" aria-hidden /> Waiting for your approval
        </CardTitle>
        <CardDescription>
          Open requests on any AegisQ account whose active policy lists one of your addresses as an approver. Found on Testnet from the
          accounts&apos; <code className="font-mono">req_new</code> events (about the last 7 days), so you do not need the contract ID.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!mine.length ? (
          <p className="text-muted-foreground">No approver address in this browser yet. Connect the approver&apos;s wallet in Settings, or unlock the vault.</p>
        ) : (
          <>
            <p className="text-muted-foreground">
              Checking as {mine.map(label).join(", ")}. <Freshness at={inbox.updatedAt} />
            </p>
            {inbox.error && !inbox.data ? (
              <ErrorCallout title="Could not search Testnet for requests" error={inbox.error} onRetry={inbox.refresh} />
            ) : !inbox.data ? (
              <LoadingBlock lines={2} />
            ) : inbox.data.length === 0 ? (
              <p>No open request is waiting for these addresses.</p>
            ) : (
              <ul className="space-y-3">
                {inbox.data.map((it) => {
                  const key = `${it.account}:${it.request.id}`;
                  const res = results[key];
                  return (
                    <li key={key} className="space-y-2 rounded-lg border p-3" data-testid="inbox-item" data-account={it.account} data-request={it.request.id}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          {formatToken(it.request.amount, it.request.token)} to <ShortAddress value={it.request.to} />
                        </span>
                        <Badge variant="outline">
                          {it.validApprovals} of {it.threshold} approvals
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          request #{it.request.id} · expires {new Date(it.request.expiresAt * 1000).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Account <FullAddress value={it.account} />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {it.canApprove.map((who) => (
                          <Button key={who} size="sm" disabled={busy !== null || !!res?.tx} onClick={() => approve(it, who)}>
                            {busy === key ? "Submitting…" : `Approve as ${label(who)}`}
                          </Button>
                        ))}
                        {it.approvedBy.length > 0 && <Badge className="bg-success/15 text-success">Approved by {it.approvedBy.map(label).join(", ")}</Badge>}
                        <Button size="sm" variant="outline" onClick={() => open(it.account)}>
                          Open account
                        </Button>
                      </div>
                      {res?.tx && (
                        <p className="text-xs">
                          Approved: <TxHashLink hash={res.tx} />
                        </p>
                      )}
                      {res?.error && <p className="text-xs text-danger">{res.error}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
