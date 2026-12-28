'use client';

import { useEffect, useRef } from 'react';
import c from './Section.module.css';

/**
 * One folded part of an /admin-stats page. Closed by default, with its headline
 * figure on the line, so a page can hold a lot and still be read at a glance.
 *
 * A link to #id opens it and scrolls to it. Browsers only do that by
 * themselves for a target already in the page, and these can stream in later.
 */
export function Section({
  id,
  title,
  figure,
  warn = false,
  children,
}: {
  id: string;
  title: string;
  figure?: React.ReactNode;
  /** The figure is bad news: show it in red. */
  warn?: boolean;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const reveal = () => {
      if (window.location.hash !== `#${id}` || !ref.current) return;
      // One inside another needs the outer ones open too.
      for (let el: Element | null = ref.current; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
      ref.current.scrollIntoView();
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, [id]);

  return (
    <details ref={ref} id={id} className={c.section}>
      <summary className={c.summary}>
        <span className={c.title}>{title}</span>
        {figure != null && <span className={`${c.figure} ${warn ? c.warn : ''}`}>{figure}</span>}
      </summary>
      <div className={c.body}>{children}</div>
    </details>
  );
}
