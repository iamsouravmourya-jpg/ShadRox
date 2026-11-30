export interface WebUser {
  id: string;
  uid: string | null;
  email: string;
  name: string;
  avatarUrl: string;
  role?: 'user' | 'admin' | 'review';
  status?: 'active' | 'blocked' | 'deleted';
  totpEnabled?: boolean;
  emailVerified: boolean;
  lastActiveAt?: string | null;
  createdAt: string;
}

export interface EntitlementSummary {
  id: string;
  planId: 'free' | 'starter';
  planName: string;
  status: 'active' | 'exhausted' | 'revoked';
  priceInr: number;
  oneTime: boolean;
  autoRenew: boolean;
  byokAllowed: boolean;
  agentsAllowed: boolean;
  teamAllowed: boolean;
  inputBaseAllowance: number;
  inputGiftAllowance: number;
  inputTotalAllowance: number;
  inputRemaining: number;
  inputUsed: number;
  outputBaseAllowance: number;
  outputGiftAllowance: number;
  outputTotalAllowance: number;
  outputRemaining: number;
  outputUsed: number;
  cacheReadTotal: number;
  cacheWriteTotal: number;
  reasoningTotal: number;
  limitReached: boolean;
  purchasedAt: string | null;
  perModel: Array<{ modelId: string; input: number; output: number }>;
}

export interface PublicApiKey {
  id: string;
  name: string;
  provider: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ReleaseArtifact {
  id: string;
  platform: 'windows' | 'macos' | 'linux';
  label: string;
  arch: string;
  format: string;
  filename: string;
  url: string;
  verifyCommand: string;
  notes: string;
}

export interface ReleasesCatalog {
  version: string;
  releaseDate: string;
  notesUrl: string;
  checksumFeedUrl: string;
  loginRequired: boolean;
  artifacts: ReleaseArtifact[];
}
