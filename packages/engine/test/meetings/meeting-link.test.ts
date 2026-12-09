import { describe, expect, it } from 'vitest';
import { findMeetingLink } from '../../src/meetings/meeting-link';

const none = { url: null, location: null, notes: null };

describe('findMeetingLink', () => {
  it('finds Meet in the notes Google writes', () => {
    expect(findMeetingLink({ ...none, notes: 'Join with Google Meet: https://meet.google.com/abc-defg-hij\nOr dial…' }))
      .toBe('https://meet.google.com/abc-defg-hij');
  });
  it('finds a Zoom link on a company subdomain, keeping its password', () => {
    expect(findMeetingLink({ ...none, location: 'https://factorial.zoom.us/j/81234567890?pwd=Xy12' }))
      .toBe('https://factorial.zoom.us/j/81234567890?pwd=Xy12');
  });
  it('leaves trailing punctuation out of a Zoom link', () => {
    expect(findMeetingLink({ ...none, location: 'https://zoom.us/j/123, Sala 4' })).toBe('https://zoom.us/j/123');
    expect(findMeetingLink({ ...none, notes: 'Entra en https://zoom.us/j/123.' })).toBe('https://zoom.us/j/123');
    expect(findMeetingLink({ ...none, notes: '[https://zoom.us/j/123];' })).toBe('https://zoom.us/j/123');
  });
  it('prefers url over location over notes', () => {
    expect(findMeetingLink({ url: 'https://meet.google.com/aaa-bbbb-ccc', location: 'https://zoom.us/j/1', notes: null }))
      .toBe('https://meet.google.com/aaa-bbbb-ccc');
  });
  it('ignores other links and returns null without one', () => {
    expect(findMeetingLink({ ...none, notes: 'Doc: https://docs.google.com/x' })).toBeNull();
    expect(findMeetingLink(none)).toBeNull();
  });
});
