import { config } from "@/lib/config";
import { registryLevel, type RiskLevel } from "@/lib/domain/risk";
import { addr, view } from "./client";

export interface Attestation {
  subject: string;
  level: RiskLevel;
  classification: number;
  flags: number;
  evidenceHash: string;
  publisher: string;
  issuedAt: string;
  expiresAt: string;
  version: number;
  revoked: boolean;
  /** Not revoked and not expired at read time. */
  live: boolean;
}

interface RawAttestation {
  subject: string;
  classification: number;
  flags: number;
  evidence_hash: Uint8Array;
  publisher: string;
  issued_at: bigint;
  expires_at: bigint;
  version: number;
  revoked: boolean;
}

const iso = (secs: bigint) => new Date(Number(secs) * 1000).toISOString();

export async function getAttestation(subject: string, nowMs: number): Promise<Attestation | null> {
  const raw = await view<RawAttestation | null | undefined>(config.registryId, "get", addr(subject));
  if (!raw) return null;
  const expiresMs = Number(raw.expires_at) * 1000;
  return {
    subject: raw.subject,
    classification: Number(raw.classification),
    level: registryLevel(Number(raw.classification)),
    flags: Number(raw.flags),
    evidenceHash: Array.from(new Uint8Array(raw.evidence_hash), (x) => x.toString(16).padStart(2, "0")).join(""),
    publisher: raw.publisher,
    issuedAt: iso(raw.issued_at),
    expiresAt: iso(raw.expires_at),
    version: Number(raw.version),
    revoked: raw.revoked,
    live: !raw.revoked && expiresMs > nowMs,
  };
}

export async function isPublisher(address: string): Promise<boolean> {
  return view<boolean>(config.registryId, "is_publisher", addr(address));
}
