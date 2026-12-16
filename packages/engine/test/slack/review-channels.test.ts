import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrRequest } from '@relay/shared';
import { channelIds, type Curated, loadCurated, loadYamlTeams, resolveTeams, teamOfYaml } from '../../src/slack/review-channels';

const team = (slug: string, name = slug): PrRequest => ({ kind: 'team', slug, name });

describe('resolveTeams', () => {
  const yaml = [
    { name: 'Finance', slug: '@factorialco/finance', channel: '#finance-alerts' },
    { name: 'Payroll Squad', slug: null, channel: 'payroll-comms' },
    { name: 'Holes', slug: 'holes', channel: 'channel-name-here' },
  ];

  it('lets the curated entry win over the YAML', () => {
    const [t] = resolveTeams([team('factorialco/finance', 'Finance')], yaml, { finance: { channel: 'team-finance', id: 'C1' } });
    expect(t).toEqual({ name: 'Finance', slug: 'factorialco/finance', channel: 'team-finance' });
  });

  it('lets a curated null mean no channel, without falling back to the YAML', () => {
    const [a, b] = resolveTeams([team('factorialco/finance', 'Finance'), team('factorialco/x', 'X')], yaml, {
      finance: { channel: null },
      x: null,
    });
    expect([a?.channel, b?.channel]).toEqual([null, null]);
  });

  it('finds the YAML by short slug, by full slug and by name', () => {
    const out = resolveTeams([team('factorialco/finance', 'F'), team('factorialco/zzz', 'Payroll Squad')], yaml, {});
    expect(out.map((t) => t.channel)).toEqual(['finance-alerts', 'payroll-comms']);
    const full = resolveTeams([team('factorialco/finance', 'F')], [{ name: null, slug: '@factorialco/finance', channel: 'c' }], {});
    expect(full[0]?.channel).toBe('c');
  });

  it('counts a placeholder as no channel', () => {
    const [t] = resolveTeams([team('factorialco/holes', 'Holes')], yaml, {});
    expect(t?.channel).toBeNull();
  });

  it('strips # and drops a placeholder from curated channels too', () => {
    const out = resolveTeams([team('o/a'), team('o/b'), team('o/c')], [], {
      a: { channel: '#team-a' },
      b: { channel: 'Channel-Name-Here' },
      c: { channel: '#channel-name-here' },
    });
    expect(out.map((t) => t.channel)).toEqual(['team-a', null, null]);
  });

  it('gives no channel for a curated entry whose channel is not text, instead of failing every team', () => {
    const curated = JSON.parse('{"fin":{"channel":5},"pay":{"channel":"payroll"}}') as Curated;
    expect(resolveTeams([team('o/fin'), team('o/pay')], [], curated).map((t) => t.channel)).toEqual([null, 'payroll']);
  });

  it('lowercases a curated or YAML channel, and keeps the team row with no channel when it is not a valid name', () => {
    const out = resolveTeams([team('o/a'), team('o/b'), team('o/c')], [{ name: 'C', slug: 'o/c', channel: 'Not A Channel!' }], {
      a: { channel: 'Team-X' },
      b: { channel: 'bad name!' },
    });
    expect(out).toEqual([
      { name: 'o/a', slug: 'o/a', channel: 'team-x' },
      { name: 'o/b', slug: 'o/b', channel: null },
      { name: 'o/c', slug: 'o/c', channel: null },
    ]);
  });

  it('ignores user requests', () => {
    expect(resolveTeams([{ kind: 'user', login: 'ana', name: 'Ana' }], yaml, {})).toEqual([]);
  });
});

describe('teamOfYaml', () => {
  it('reads the top-level fields and strips quotes and comments', () => {
    const text = 'name: Finance # the team\ngithub-slug: "@factorialco/finance"\nslack_channel_communications: \'#fin\'\nmembers:\n  - name: nested\n';
    expect(teamOfYaml(text)).toEqual({ name: 'Finance', slug: '@factorialco/finance', channel: '#fin' });
  });
});

describe('channelIds', () => {
  it('maps each curated channel that has an id', () => {
    const ids = channelIds({ a: { channel: 'chan-a', id: 'C1' }, b: { channel: 'chan-b' }, c: { channel: null, id: 'C3' }, d: null });
    expect([...ids]).toEqual([['chan-a', 'C1']]);
  });

  it('skips a curated entry whose channel or id is not text', () => {
    const curated = JSON.parse('{"a":{"channel":5,"id":"C1"},"b":{"channel":"chan-b","id":7},"c":"chan-c"}') as Curated;
    expect([...channelIds(curated)]).toEqual([]);
  });

  it('keys a curated channel by its lowercased name', () => {
    expect([...channelIds({ a: { channel: '#Team-X', id: 'C1' } })]).toEqual([['team-x', 'C1']]);
  });

  it('keys a curated channel written with # by its bare name', () => {
    expect([...channelIds({ a: { channel: '#chan-a', id: 'C1' }, b: { channel: 'channel-name-here', id: 'C2' } })]).toEqual([['chan-a', 'C1']]);
  });
});

describe('files', () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });
  const tmp = async () => (dir = await mkdtemp(join(tmpdir(), 'relay-review-channels-')));

  it('loadCurated reads the teams map', async () => {
    const d = await tmp();
    await writeFile(join(d, 'c.json'), JSON.stringify({ teams: { a: { channel: 'x', id: 'C1' } } }));
    expect(await loadCurated(join(d, 'c.json'))).toEqual({ a: { channel: 'x', id: 'C1' } });
  });

  it('loadCurated gives {} for a missing file and for bad JSON', async () => {
    const d = await tmp();
    await writeFile(join(d, 'bad.json'), '{nope');
    expect(await loadCurated(join(d, 'missing.json'))).toEqual({});
    expect(await loadCurated(join(d, 'bad.json'))).toEqual({});
  });

  it('loadYamlTeams reads the YAML files and gives [] for a missing dir', async () => {
    const d = await tmp();
    await mkdir(join(d, 'teams'));
    await writeFile(join(d, 'teams', 'fin.yml'), 'name: Finance\ngithub-slug: finance\nslack_channel_communications: fin\n');
    await writeFile(join(d, 'teams', 'notes.txt'), 'name: Ignored\n');
    expect(await loadYamlTeams(join(d, 'teams'))).toEqual([{ name: 'Finance', slug: 'finance', channel: 'fin' }]);
    expect(await loadYamlTeams(join(d, 'nope'))).toEqual([]);
  });
});
