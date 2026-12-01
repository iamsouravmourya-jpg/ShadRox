'use client'

import Link from 'next/link'
import { Check, Download, Gift, Sparkles } from 'lucide-react'
import { Reveal } from './reveal'

export function StarterPricing() {
  return (
    <section id="pricing" className="border-t border-[var(--line)] bg-[var(--bg2)] py-20 lg:py-24">
      <div className="container-page">
        <div className="mx-auto mb-12 max-w-[740px] text-center">
          <Reveal>
            <p className="eyebrow mb-3">Pricing</p>
          </Reveal>
          <Reveal delay={80}>
            <h2 className="text-[clamp(1.75rem,3.6vw,2.75rem)] font-bold leading-[1.1] tracking-[-0.04em] text-[var(--ink)]">
              Free forever with BYOK, or{' '}
              <em className="font-normal italic text-[var(--ac)]">₹649 one-time.</em>
            </h2>
          </Reveal>
          <Reveal delay={140}>
            <p className="mx-auto mt-4 max-w-[600px] text-pretty text-base leading-7 text-[var(--mut)]">
              Download with zero sign-in on Free BYOK, or unlock ShadRox Starter for a fixed
              one-time token pool with 90/10 smart model routing and no recurring subscription.
            </p>
          </Reveal>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Reveal>
            <div className="flex h-full flex-col justify-between rounded-3xl border border-[var(--line)] bg-[var(--card)] p-7 sm:p-8">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-xl font-bold text-[var(--ink)]">Free · BYOK</h3>
                  <span className="font-mono text-2xl font-bold tabular-nums text-[var(--ink)]">₹0</span>
                </div>
                <p className="mt-2 text-sm text-[var(--mut)]">
                  No sign-in needed to download. Bring your own Gemini, Groq, Anthropic, OpenAI, or Ollama key.
                </p>
                <ul className="mt-6 space-y-2.5 text-sm text-[var(--ink2)]">
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-500" aria-hidden />
                    Full desktop editor, live preview, Git diff review &amp; terminal
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-500" aria-hidden />
                    0 managed tokens — unlimited local turns via your own key
                  </li>
                </ul>
              </div>
              <Link href="/download" className="cta-ghost mt-8 w-full">
                <Download className="size-4" aria-hidden />
                Download Free (No Login)
              </Link>
            </div>
          </Reveal>

          <Reveal delay={90}>
            <div className="flex h-full flex-col justify-between rounded-3xl border border-[var(--ac)]/40 bg-[var(--card)] p-7 sm:p-8">
              <div>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xl font-bold text-[var(--ink)]">ShadRox Starter</h3>
                    <p className="mt-0.5 text-xs font-semibold text-[var(--ac)]">One-time purchase · Never renews</p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-3xl font-bold tabular-nums text-[var(--ink)]">₹649</span>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--mut)]">ONE-TIME</div>
                  </div>
                </div>

                <div className="mt-5 space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--bg2)] p-4 text-xs">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
                      <Gift className="size-3.5 text-emerald-500" aria-hidden />
                      Input Pool
                    </span>
                    <span className="text-[var(--ink2)]">6M base + 4M GIFT = 10M</span>
                  </div>
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
                      <Sparkles className="size-3.5 text-[var(--ac)]" aria-hidden />
                      Output Pool
                    </span>
                    <span className="text-[var(--ink2)]">2M base + 1M GIFT = 3M</span>
                  </div>
                </div>

                <ul className="mt-5 space-y-2 text-sm text-[var(--ink2)]">
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-500" aria-hidden />
                    Input models: Claude Haiku 5.5, Qwen3.7 Flash, GPT-6 Luna
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-500" aria-hidden />
                    90/10 output routing: Qwen3.8 Flash &amp; DeepSeek V4.1 Flash
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-500" aria-hidden />
                    No agents, no team seats · BYOK always stays unlocked
                  </li>
                </ul>
              </div>

              <Link href="/download" className="cta-primary mt-8 w-full">
                Get Started on Desktop
              </Link>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
