import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Markdown } from './Markdown';

function html(text: string) {
  return render(<Markdown text={text} />).container;
}

describe('Markdown', () => {
  it('renders into a conversation body', () => {
    expect(html('hola').firstElementChild).toHaveClass('conversation__body', 'markdown');
  });

  it('renders bold and inline code', () => {
    const c = html('**hola** y `x`');
    expect(c.querySelector('strong')).toHaveTextContent('hola');
    expect(c.querySelector('code')).toHaveTextContent('x');
  });

  it('renders a fenced block as pre > code', () => {
    expect(html('```\nconst a = 1;\n```').querySelector('pre > code')).toHaveTextContent('const a = 1;');
  });

  it('renders a list with its items', () => {
    expect(html('- a\n- b').querySelectorAll('ul > li')).toHaveLength(2);
  });

  it('opens links outside the app', () => {
    const a = html('[PR](https://x)').querySelector('a');
    expect(a).toHaveAttribute('href', 'https://x');
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noreferrer');
  });

  it('renders only http, https and mailto links as links', () => {
    for (const href of ['src/a.tsx', 'file:///etc/passwd', 'javascript:alert(1)']) {
      const c = html(`[x](${href})`);
      expect(c.querySelector('a')).toBeNull();
      expect(c).toHaveTextContent('x');
    }
    expect(html('[m](mailto:a@b.c)').querySelector('a')).toHaveAttribute('href', 'mailto:a@b.c');
  });

  it('renders a GFM table', () => {
    expect(html('| a | b |\n|---|---|\n| 1 | 2 |').querySelector('table')).not.toBeNull();
  });

  it('never renders raw HTML', () => {
    const c = html('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(c.querySelector('script')).toBeNull();
    expect(c.querySelector('img')).toBeNull();
    expect(c).toHaveTextContent('<script>alert(1)</script>');
  });

  it('never loads an image: a web one becomes a link, labelled by its alt text or its address', () => {
    const c = html('![gráfico](https://evil.example/p.png) y ![](https://evil.example/q.png)');
    expect(c.querySelector('img')).toBeNull();
    const links = c.querySelectorAll('a');
    expect(links[0]).toHaveAttribute('href', 'https://evil.example/p.png');
    expect(links[0]).toHaveTextContent('gráfico');
    expect(links[1]).toHaveTextContent('https://evil.example/q.png');
  });

  it('shows the alt text of any other image as plain text', () => {
    const c = html('![local](file:///etc/passwd)');
    expect(c.querySelector('img')).toBeNull();
    expect(c.querySelector('a')).toBeNull();
    expect(c).toHaveTextContent('local');
  });
});
