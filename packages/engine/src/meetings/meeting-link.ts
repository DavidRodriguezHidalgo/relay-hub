const MEETING_LINK =
  /https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}|https:\/\/([\w-]+\.)?zoom\.us\/(j|my)\/[^\s<>"')]*[^\s<>"').,;\]]/;

/** The first Meet or Zoom link in the event's url, location or notes, in that order, exactly as written. */
export function findMeetingLink(fields: { url: string | null; location: string | null; notes: string | null }): string | null {
  for (const text of [fields.url, fields.location, fields.notes]) {
    const link = text?.match(MEETING_LINK)?.[0];
    if (link) return link;
  }
  return null;
}
