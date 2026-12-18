const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const LINK = new RegExp(`^claude://claude\\.ai/epitaxy/local_${UUID}$`);

/** The link that opens a Claude app session, or null when `id` is not a session's UUID. */
export const claudeSessionLink = (id: string): string | null => {
  const link = `claude://claude.ai/epitaxy/local_${id}`;
  return LINK.test(link) ? link : null;
};

/** Whether a URL may leave the app: any URL except a `claude:` one that is not a session link. */
export const mayOpenExternally = (url: string): boolean => !/^claude:/i.test(url) || LINK.test(url);
