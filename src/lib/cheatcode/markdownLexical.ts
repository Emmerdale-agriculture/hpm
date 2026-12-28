/**
 * Markdown → the Lexical editor state Payload stores, so an article draft
 * opens in the editor with real headings, lists and links. Raw HTML and
 * images in the markdown are dropped: drafts have neither.
 */

import { marked, type Token, type Tokens } from 'marked';

type Node = Record<string, unknown>;

const BOLD = 1;
const ITALIC = 2;
const CODE = 16;

const block = (type: string, children: Node[], extra: Node = {}): Node => ({
  type,
  format: '',
  indent: 0,
  version: 1,
  direction: 'ltr',
  children,
  ...extra,
});
const text = (value: string, format: number): Node => ({ type: 'text', text: value, format, mode: 'normal', style: '', detail: 0, version: 1 });

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);

/** Only our own paths, web pages, email and phone links. */
const safeUrl = (href: string) => /^(?:\/(?!\/)|https?:\/\/|mailto:|tel:|#)/i.test(href);

function inline(tokens: Token[] | undefined, format = 0): Node[] {
  return (tokens ?? []).flatMap((t): Node[] => {
    switch (t.type) {
      case 'strong':
        return inline((t as Tokens.Strong).tokens, format | BOLD);
      case 'em':
        return inline((t as Tokens.Em).tokens, format | ITALIC);
      case 'codespan':
        return [text(decode((t as Tokens.Codespan).text), format | CODE)];
      case 'br':
        return [{ type: 'linebreak', version: 1 }];
      case 'link': {
        const l = t as Tokens.Link;
        const children = inline(l.tokens, format);
        if (!safeUrl(l.href)) return children;
        return [
          { type: 'link', format: '', indent: 0, version: 3, direction: 'ltr', children, fields: { linkType: 'custom', url: l.href, newTab: false } },
        ];
      }
      case 'html':
      case 'image':
        return [];
      default: {
        const nested = (t as { tokens?: Token[] }).tokens;
        if (nested?.length) return inline(nested, format);
        const value = decode(String((t as { text?: string }).text ?? '').replace(/\n/g, ' '));
        return value ? [text(value, format)] : [];
      }
    }
  });
}

function list(t: Tokens.List): Node {
  const start = typeof t.start === 'number' ? t.start : 1;
  return block(
    'list',
    t.items.flatMap((item, i) => {
      // A nested list is a sibling item of its own in Lexical.
      const nested = item.tokens.filter((x) => x.type === 'list') as Tokens.List[];
      const own = item.tokens.filter((x) => x.type !== 'list' && x.type !== 'space');
      const children = own.flatMap((x, n) => [...(n > 0 ? [{ type: 'linebreak', version: 1 }] : []), ...inline([x])]);
      return [
        block('listitem', children, { value: start + i }),
        ...nested.map((n) => block('listitem', [list(n)], { value: start + i + 1 })),
      ];
    }),
    { listType: t.ordered ? 'number' : 'bullet', tag: t.ordered ? 'ol' : 'ul', start },
  );
}

function blocks(tokens: Token[]): Node[] {
  return tokens.flatMap((t): Node[] => {
    switch (t.type) {
      case 'heading': {
        // The page's title is its h1, so nothing in the body is.
        const h = t as Tokens.Heading;
        return [block('heading', inline(h.tokens), { tag: `h${Math.min(6, Math.max(2, h.depth))}` })];
      }
      case 'paragraph':
      case 'text': {
        const children = inline((t as Tokens.Paragraph).tokens ?? [t]);
        return children.length ? [block('paragraph', children, { textFormat: 0 })] : [];
      }
      case 'list':
        return [list(t as Tokens.List)];
      case 'blockquote':
        return [block('quote', (t as Tokens.Blockquote).tokens.flatMap((x) => inline((x as Tokens.Paragraph).tokens)))];
      case 'table': {
        // The editor has no table: one line per row, "Heading: value".
        const table = t as Tokens.Table;
        return [
          block(
            'list',
            table.rows.map((row, i) =>
              block(
                'listitem',
                row.flatMap((cell, n) => [
                  ...(n > 0 ? [text('; ', 0)] : []),
                  ...inline(table.header[n]?.tokens, BOLD),
                  text(': ', BOLD),
                  ...inline(cell.tokens),
                ]),
                { value: i + 1 },
              ),
            ),
            { listType: 'bullet', tag: 'ul', start: 1 },
          ),
        ];
      }
      case 'code':
        return [block('paragraph', [text((t as Tokens.Code).text, CODE)], { textFormat: 0 })];
      default:
        return [];
    }
  });
}

export function markdownToLexical(markdown: string): { root: Node } {
  return { root: block('root', blocks(marked.lexer(markdown))) };
}
