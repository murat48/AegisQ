"use client";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseAmount } from "@/lib/domain/amount";
import { assetOf, formatToken, PAY_ASSETS } from "@/lib/domain/assets";

export interface AssetAmountValue {
  token: string;
  raw: string;
}

/**
 * Asset + exact amount. Assets that are not on the account's allow-list stay
 * selectable but are marked, because the contract refuses them (#3).
 */
export function AssetAmountInput({
  value,
  onChange,
  available,
  allowedTokens,
}: {
  value: AssetAmountValue;
  onChange: (v: AssetAmountValue) => void;
  /** Balance of the selected asset, when known. */
  available?: bigint;
  allowedTokens?: string[];
}) {
  const id = useId();
  const asset = assetOf(value.token) ?? PAY_ASSETS[0];
  const parsed = value.raw.length > 0 ? parseAmount(value.raw, asset.decimals) : null;
  const over = parsed?.ok && available !== undefined && parsed.value > available;
  const notAllowed = allowedTokens !== undefined && !allowedTokens.includes(asset.token);
  return (
    <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-asset`}>Asset</Label>
        <select
          id={`${id}-asset`}
          className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
          value={asset.token}
          onChange={(e) => onChange({ ...value, token: e.target.value })}
        >
          {PAY_ASSETS.map((a) => (
            <option key={a.token} value={a.token}>
              {a.label}
              {allowedTokens && !allowedTokens.includes(a.token) ? " · not allowed by policy" : ""}
            </option>
          ))}
        </select>
        {notAllowed && <p className="text-xs text-warning">Not on this account&apos;s allow-list: the contract refuses it (#3). Allow it on Policies.</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-amount`}>
          Amount ({asset.code}, up to {asset.decimals} decimals)
        </Label>
        <Input
          id={`${id}-amount`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0000000"
          value={value.raw}
          aria-invalid={(parsed && !parsed.ok) || over || undefined}
          aria-describedby={`${id}-help`}
          onChange={(e) => onChange({ ...value, raw: e.target.value })}
          className="font-mono"
        />
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {parsed && !parsed.ok ? (
            <span className="text-danger">{parsed.error}</span>
          ) : parsed?.ok ? (
            <>
              Exact: <span className="font-mono">{parsed.value.toString()}</span> base units
              {over && <span className="text-danger"> · exceeds available balance</span>}
            </>
          ) : null}
          {available !== undefined && <> · Available: {formatToken(available, asset.token)}</>}
        </p>
      </div>
    </div>
  );
}
