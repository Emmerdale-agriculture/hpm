'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './TikTokEmbed.module.css';

const EMBED_SRC = 'https://www.instagram.com/embed.js';

type Props = {
  /** Canonical post/reel URL, e.g. https://www.instagram.com/reel/ABC123/ */
  permalink: string;
  /** Shown as the fallback link text until the player loads. */
  caption: string;
};

type InstgrmWindow = Window & { instgrm?: { Embeds?: { process?: () => void } } };

/**
 * Instagram's official blockquote embed, lazy-loaded the same way as
 * TikTokEmbed: embed.js is only injected once the blockquote nears the
 * viewport. If the script is already on the page (client-side navigation,
 * or a second embed), ask it to re-scan instead of loading it again. The
 * link inside the blockquote stays a working fallback if the script is
 * blocked.
 */
export function InstagramEmbed({ permalink, caption }: Props) {
  const ref = useRef<HTMLQuoteElement>(null);
  const [nearViewport, setNearViewport] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearViewport(true);
          io.disconnect();
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!nearViewport) return;
    const w = window as InstgrmWindow;
    if (w.instgrm?.Embeds?.process) {
      w.instgrm.Embeds.process();
      return;
    }
    let script = document.querySelector<HTMLScriptElement>(`script[src="${EMBED_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = EMBED_SRC;
      script.async = true;
      document.body.appendChild(script);
    }
  }, [nearViewport]);

  return (
    <blockquote
      ref={ref}
      className={`instagram-media ${styles.embed}`}
      data-instgrm-captioned=""
      data-instgrm-permalink={permalink}
      data-instgrm-version="14"
      style={{ background: '#fff' }}
    >
      <a href={permalink} target="_blank" rel="noreferrer">
        {caption || 'View this video on Instagram'}
      </a>
    </blockquote>
  );
}
