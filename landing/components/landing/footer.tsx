'use client'

import Link from 'next/link'
import { APP_VERSION, LATEST_RELEASE_URL, RELEASES_URL } from '@/lib/download'
import { Logo } from './navbar'

const cols = [
  {
    title: 'Product',
    links: [
      { label: 'Features', href: '/features' },
      { label: 'How it works', href: '/how-it-works' },
      { label: 'Privacy', href: '/privacy' },
      { label: 'Terms of Service', href: '/beta-terms' },
    ],
  },
  {
    title: 'Download',
    links: [
      { label: `Windows (v${APP_VERSION})`, href: '/download' },
      { label: 'All releases', href: RELEASES_URL },
      { label: `v${APP_VERSION} release notes`, href: LATEST_RELEASE_URL },
    ],
  },
  {
    title: 'Support',
    links: [
      { label: 'FAQ', href: '/faq' },
      { label: 'Report an issue', href: '/faq#support' },
    ],
  },
]

export function Footer() {
  return (
    <footer className="border-t border-[var(--line)] bg-[var(--bg2)] py-14 lg:py-16">
      <div className="container-page">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.6fr_repeat(3,1fr)] lg:gap-12">
          <div>
            <Logo />
            <p className="mt-4 max-w-[280px] text-[13.5px] leading-6 text-[var(--mut)]">
              A native desktop workspace for local projects. Editor, AI chat, preview, Git tools
              and terminal — in one app.
            </p>
          </div>

          {cols.map((col) => (
            <div key={col.title}>
              <h3 className="mb-4 text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--ink)]">
                {col.title}
              </h3>
              <ul className="space-y-1.5">
                {col.links.map((l) => (
                  <li key={l.label}>
                    {'external' in l && l.external ? (
                      <a
                        href={l.href}
                        className="inline-block py-1 text-[13.5px] text-[var(--mut)] transition-colors hover:text-[var(--ac)]"
                      >
                        {l.label}
                      </a>
                    ) : (
                      <Link
                        href={l.href}
                        className="inline-block py-1 text-[13.5px] text-[var(--mut)] transition-colors hover:text-[var(--ac)]"
                      >
                        {l.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-[var(--line)] pt-7 text-xs text-[var(--mut)] sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 ShadRox. All rights reserved.</span>
          <span className="shrink-0">Made in India 🇮🇳</span>
        </div>
      </div>
    </footer>
  )
}