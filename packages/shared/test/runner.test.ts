import { describe, expect, it } from 'vitest';
import { attachmentExtension } from '../src/runner';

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
