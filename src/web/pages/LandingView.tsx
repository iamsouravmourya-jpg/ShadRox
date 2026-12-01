import type { LandingNavigate } from '../components/landing/HomeSections';
import {
  BetaCta,
  BetaHonesty,
  Faq,
  Features,
  FeedbackNote,
  Hero,
  HowItWorks,
  LocalEnclave,
  Marquee,
  PreviewSupport,
  Privacy,
  RoutingShowcase,
  StarterPricing,
  Stats,
  WhatsNew,
  WhyNot
} from '../components/landing/HomeSections';
import { CapabilitySheet } from '../components/landing/CapabilitySheet';
import {
  BetaTermsSections,
  FeaturesCtaBand,
  HowItWorksDeepDive,
  OwnershipGrid,
  PageCtaBand,
  PageHeader,
  PrivacyDetail,
  ReleasesContent
} from '../components/landing/DetailSections';

export type LandingPage =
  | 'home'
  | 'features'
  | 'how-it-works'
  | 'pricing'
  | 'privacy'
  | 'beta-terms'
  | 'releases';

interface LandingViewProps {
  onNavigate: LandingNavigate;
  onAuthSuccess: () => Promise<void>;
  page?: LandingPage;
}

export function LandingView({ onNavigate, onAuthSuccess, page = 'home' }: LandingViewProps) {
  switch (page) {
    case 'features':
      return (
        <>
          <PageHeader
            eyebrow="Features"
            title="Every tool,"
            accent="one window."
            sub="ShadRox keeps the project files, editor, AI chat, local preview, Git tools and terminal side by side on your desktop. Here is the short version, then the full capability sheet underneath it."
          />
          <Features onNavigate={onNavigate} />
          <CapabilitySheet />
          <FeaturesCtaBand onNavigate={onNavigate} />
        </>
      );

    case 'how-it-works':
      return (
        <>
          <PageHeader
            eyebrow="How it works"
            title="From folder"
            accent="to commit."
            sub="ShadRox is a local-first workspace for Windows. Open a project folder, bring your own AI key, and stay in control of every change — here is the whole path, from first sign-in to your first commit."
          />
          <HowItWorks />
          <HowItWorksDeepDive />
          <OwnershipGrid />
          <PageCtaBand
            eyebrow="Ready when you are"
            title="Try it on"
            accent="your own project."
            sub={`Free download for Windows 10 and 11 (64-bit). Sign in with Google, open a folder, connect your key — your first session starts right here.`}
            onNavigate={onNavigate}
            secondary={{ label: 'Read release notes', href: '/releases' }}
          />
        </>
      );

    case 'pricing':
      return (
        <>
          <PageHeader
            eyebrow="Pricing"
            title="Plans that"
            accent="stay out of your way."
            sub="Start free with your own API keys, or unlock a fixed one-time Starter token pool with 90/10 smart routing. No subscription, no auto-renew, BYOK always unlocked."
          />
          <StarterPricing onNavigate={onNavigate} />
          <PageCtaBand
            eyebrow="Get the beta"
            title="Download and"
            accent="start building."
            sub="The installer is free during beta and works on Windows 10 or 11 (64-bit). Sign in with Google on first launch, then connect your own provider key."
            onNavigate={onNavigate}
            secondary={{ label: 'Read the FAQ', href: '/#faq' }}
          />
        </>
      );

    case 'privacy':
      return (
        <>
          <PageHeader
            eyebrow="Privacy"
            title="Local-first,"
            accent="by design."
            sub="Your project folder is opened and edited on your computer. When you ask AI for help, the prompt and the project context you choose go to the provider you configured — and your provider key never reaches ShadRox."
          />
          <Privacy />
          <PrivacyDetail />
          <PageCtaBand
            eyebrow="Get the beta"
            title="Check it against"
            accent="your own project."
            sub="Free to download — sign in with Google, then connect your own provider key."
            onNavigate={onNavigate}
            secondary={{ label: 'Read the FAQ', href: '/#faq' }}
          />
        </>
      );

    case 'beta-terms':
      return (
        <>
          <PageHeader
            eyebrow="Beta Terms"
            title="Beta Terms"
            accent="of Service."
            sub="Terms for the ShadRox Windows beta. By using the beta, you agree to these terms."
          />
          <BetaTermsSections onNavigate={onNavigate} />
        </>
      );

    case 'releases':
      return (
        <>
          <PageHeader
            eyebrow="Releases"
            title="What's new"
            accent="in ShadRox."
            sub="Every official ShadRox build is distributed from the official release feed. Here is what changed in the current version, how updates reach you, and how older installers are rotated."
          />
          <ReleasesContent onNavigate={onNavigate} />
        </>
      );

    default:
      return (
        <>
          <Hero onNavigate={onNavigate} onAuthSuccess={onAuthSuccess} />
          <Stats />
          <Marquee />
          <WhatsNew onNavigate={onNavigate} />
          <Features onNavigate={onNavigate} />
          <RoutingShowcase />
          <HowItWorks />
          <StarterPricing onNavigate={onNavigate} />
          <WhyNot />
          <PreviewSupport />
          <Privacy />
          <LocalEnclave onNavigate={onNavigate} />
          <FeedbackNote />
          <BetaHonesty onNavigate={onNavigate} />
          <Faq limit={10} />
          <BetaCta onNavigate={onNavigate} />
        </>
      );
  }
}