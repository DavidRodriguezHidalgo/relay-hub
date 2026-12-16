import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseChannel, type PrRequest } from '@relay/shared';

/** What a team's YAML says about itself. */
export interface YamlTeam {
  name: string | null;
  slug: string | null;
  channel: string | null;
}

/** One entry of the curated review-channels file; a null channel says the team has no review channel. */
export interface CuratedChannel {
  channel: string | null;
  id?: string;
}

export type Curated = Record<string, CuratedChannel | null>;

export interface ResolvedTeam {
  name: string;
  slug: string;
  channel: string | null;
}

const PLACEHOLDER_CHANNEL = /^channel-name-here$/i;

/** A channel name without its '#', lowercase; null for none, a placeholder or something that is not a channel name. */
const cleanChannel = (channel: unknown): string | null => {
  const name = typeof channel === 'string' && channel ? parseChannel(channel) : null;
  return name && !PLACEHOLDER_CHANNEL.test(name) ? name : null;
};

/** The top-level `name:`, `github-slug:` and `slack_channel_communications:` of a team YAML. */
export function teamOfYaml(text: string): YamlTeam {
  const top = (key: string): string | null =>
    text
      .match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))?.[1]
      ?.replace(/\s+#.*$/, '')
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2') || null;
  return { name: top('name'), slug: top('github-slug'), channel: top('slack_channel_communications') };
}

/** The curated `teams` map; empty when the file is missing or is not a JSON object. */
export async function loadCurated(path: string): Promise<Curated> {
  try {
    const teams = (JSON.parse(await readFile(path, 'utf8')) as { teams?: unknown }).teams;
    return teams && typeof teams === 'object' && !Array.isArray(teams) ? (teams as Curated) : {};
  } catch {
    return {};
  }
}

/** Every team YAML in `dir`; empty when the directory cannot be read. */
export async function loadYamlTeams(dir: string): Promise<YamlTeam[]> {
  try {
    const files = (await readdir(dir)).filter((f) => /\.ya?ml$/.test(f));
    return await Promise.all(files.map(async (f) => teamOfYaml(await readFile(join(dir, f), 'utf8'))));
  } catch {
    return [];
  }
}

/** Lowercased Slack channel name → Slack id, for the curated channels that have one. */
export function channelIds(curated: Curated): Map<string, string> {
  return new Map(Object.values(curated).flatMap((c) => (cleanChannel(c?.channel) && typeof c?.id === 'string' && c.id ? [[cleanChannel(c.channel)!, c.id] as const] : [])));
}

/**
 * The channel to ask each requested team in. The curated entry wins, even when its channel is null;
 * then the YAML by short slug, by full slug, then by name. A placeholder counts as no channel.
 */
export function resolveTeams(requests: PrRequest[], yamlTeams: YamlTeam[], curated: Curated): ResolvedTeam[] {
  const bySlug = new Map(yamlTeams.flatMap((t) => (t.slug ? [[t.slug.replace(/^@/, '').toLowerCase(), t] as const] : [])));
  const byName = new Map(yamlTeams.flatMap((t) => (t.name ? [[t.name.toLowerCase(), t] as const] : [])));
  return requests.flatMap((r) => {
    if (r.kind !== 'team') return [];
    const slug = r.slug.toLowerCase();
    const short = slug.split('/').pop() ?? slug;
    if (Object.hasOwn(curated, short)) return [{ name: r.name, slug: r.slug, channel: cleanChannel(curated[short]?.channel) }];
    const team = bySlug.get(short) ?? bySlug.get(slug) ?? byName.get(r.name.toLowerCase());
    return [{ name: r.name, slug: r.slug, channel: cleanChannel(team?.channel) }];
  });
}
