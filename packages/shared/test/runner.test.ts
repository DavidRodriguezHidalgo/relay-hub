import { describe, expect, it } from 'vitest';
import { MAX_ATTACHMENT_BYTES, attachmentExtension, attachmentTooLarge } from '../src/runner';

describe('attachmentExtension', () => {
  it('is null for a name that is only an extension', () => {
    expect(attachmentExtension('.png')).toBeNull();
  });

  it('is the lower-case extension with its dot', () => {
    expect(attachmentExtension('a.PNG')).toBe('.png');
    expect(attachmentExtension('foto.final.jpeg')).toBe('.jpeg');
  });

  it('is null for an extension that is not an image, or for none', () => {
    expect(attachmentExtension('a.svg')).toBeNull();
    expect(attachmentExtension('png')).toBeNull();
  });
});

describe('attachmentTooLarge', () => {
  it('caps an image at 5 MB and names the file', () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(5 * 1024 * 1024);
    expect(attachmentTooLarge('a.png')).toBe('La imagen pesa más de 5 MB: a.png');
  });
});
