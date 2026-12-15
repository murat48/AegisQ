/** Client-safe copy of the /api/intel response type. */
export interface DirectoryResult {
  source: "StellarExpert public directory";
  network: "public";
  status: "listed" | "not_listed" | "unavailable";
  name?: string;
  domain?: string | null;
  tags: string[];
  fetchedAt: string;
  expiresAt: string;
  error?: string;
}
