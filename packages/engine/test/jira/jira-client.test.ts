import { describe, expect, it, vi } from 'vitest';
import { acliFailure, JiraClient } from '../../src/jira/jira-client';

describe('JiraClient', () => {
  it('lists assigned open issues with the exact JQL, newest first', async () => {
    const run = vi.fn(async () => JSON.stringify([{ key: 'FCT-1', fields: { summary: 'Fix PO', status: { name: 'En curso' } } }]));
    await expect(new JiraClient({ run }).listAssigned()).resolves.toEqual([
      { key: 'FCT-1', summary: 'Fix PO', status: 'En curso', url: 'https://factorialmakers.atlassian.net/browse/FCT-1' },
    ]);
    expect(run).toHaveBeenCalledWith(['jira', 'workitem', 'search', '--jql',
      'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
      '--fields', 'key,summary,status', '--limit', '50', '--json']);
  });

  it('flattens an ADF description to plain text, paragraphs on their own lines', async () => {
    const adf = { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Line one' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item' }] }] }] },
    ] };
    const run = vi.fn(async () => JSON.stringify({ key: 'FCT-1', fields: { summary: 'S', status: { name: 'X' }, description: adf } }));
    const issue = await new JiraClient({ run, site: 'example.atlassian.net' }).issue('FCT-1');
    expect(issue.description).toBe('Line one\n- item');
    expect(issue.url).toBe('https://example.atlassian.net/browse/FCT-1');
    expect(run).toHaveBeenCalledWith(['jira', 'workitem', 'view', 'FCT-1', '--fields', 'summary,status,description', '--json']);
  });

  it('reads a missing description as empty', async () => {
    const run = vi.fn(async () => JSON.stringify({ key: 'FCT-2', fields: { summary: 'S', status: { name: 'X' }, description: null } }));
    await expect(new JiraClient({ run }).issue('FCT-2')).resolves.toMatchObject({ key: 'FCT-2', description: '' });
  });

  it('explains how to fix acli when it fails', async () => {
    const run = vi.fn(async () => { throw new Error('unauthorized'); });
    await expect(new JiraClient({ run }).listAssigned()).rejects.toThrow('Jira no responde: unauthorized. Comprueba «acli jira auth status» en la terminal.');
  });

  it('explains how to fix acli when it answers with something other than JSON', async () => {
    const run = vi.fn(async () => 'Error: not logged in');
    await expect(new JiraClient({ run }).issue('FCT-1')).rejects.toThrow(/^Jira no responde: .*Comprueba «acli jira auth status» en la terminal\.$/);
  });

  it('says acli timed out instead of a bare «Command failed»', () => {
    const err = Object.assign(new Error('Command failed: acli jira workitem search'), { killed: true, signal: 'SIGTERM', stderr: '' });
    expect(acliFailure(err)).toBe('acli no respondió en 20 s');
  });

  it('gives the error acli wrote, without its mark', () => {
    const err = Object.assign(new Error('Command failed: acli jira workitem search'), { killed: false, code: 1, stderr: '✗ Error: failed to search work items\n' });
    expect(acliFailure(err)).toBe('failed to search work items');
  });

  it('keeps the first line acli wrote, without its closing full stop', () => {
    const err = Object.assign(new Error('Command failed: acli'), { killed: false, code: 1, stderr: '✗ Error: token expired.\nhint: run acli jira auth login\n' });
    expect(acliFailure(err)).toBe('token expired');
  });

  it('does not call too much output a timeout', () => {
    const err = Object.assign(new Error('stdout maxBuffer length exceeded'), { killed: true, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stderr: '' });
    expect(acliFailure(err)).toBe('stdout maxBuffer length exceeded');
  });

  it('falls back to the message when acli wrote nothing', () => {
    expect(acliFailure(Object.assign(new Error('spawn acli ENOENT'), { code: 'ENOENT' }))).toBe('spawn acli ENOENT');
  });
});
