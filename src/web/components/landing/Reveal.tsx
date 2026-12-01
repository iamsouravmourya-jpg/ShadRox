import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';

interface RevealProps {
  children: ReactNode;
  /** Delay before the reveal transition starts, in ms. Useful for staggering. */
  delay?: number;
  /** Reveal style: slide-up (default) or scale-in. */
  variant?: 'up' | 'scale';
  /** Render as a different element (defaults to div). */
  as?: ElementType;
  /** Extra classes for the wrapper. */
  className?: string;
  /** Only animate the first time it enters the viewport (default true). */
  once?: boolean;
  /** Margin around the root used for the IntersectionObserver rootMargin. */
  rootMargin?: string;
}

/**
 * Fades/slides children into view using IntersectionObserver. Honours the OS
 * "reduce motion" setting by showing content immediately.
 */
export function Reveal({
  children,
  delay = 0,
  variant = 'up',
  as: Tag = 'div',
  className,
  once = true,
  rootMargin = '0px 0px -10% 0px'
}: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setVisible(false);
        }
      },
      { rootMargin, threshold: 0.1 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [once, rootMargin]);

  const base =
    variant === 'scale'
      ? 'reveal-item reveal-scale'
      : 'reveal-item';

  return (
    <Tag
      ref={ref as never}
      className={`${base} ${visible ? 'is-visible' : ''} ${className ?? ''}`}
      style={{ '--reveal-delay': `${delay}ms` } as CSSProperties}
    >
      {children}
    </Tag>
  );
}