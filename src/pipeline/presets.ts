/** Preset briefs. The scripted model has pre-authored content for each id. */
export interface PresetBrief {
  id: string;
  short: string;
  brief: string;
}

export const PRESET_BRIEFS: PresetBrief[] = [
  {
    id: "managed-postgres",
    short: "Managed Postgres",
    brief: "Should a 12-person team move its self-hosted Postgres to a managed service?",
  },
  {
    id: "buy-auth",
    short: "Buy an identity provider",
    brief: "Should a 30-person startup replace its home-built login with a hosted identity provider?",
  },
  {
    id: "monorepo",
    short: "Monorepo",
    brief: "Should we merge our four services and two frontends into a monorepo?",
  },
];

export const MAX_BRIEF_CHARS = 400;
export const MIN_BRIEF_CHARS = 12;

export function findPreset(id: string | null | undefined): PresetBrief | undefined {
  return PRESET_BRIEFS.find((p) => p.id === id);
}
