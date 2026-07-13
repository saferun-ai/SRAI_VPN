import { CreditCard, Link2, ShieldCheck, Sparkles, WalletCards } from 'lucide-react';
import { HintChip } from './HintChip';
import { IconTile } from './IconTile';

interface HeroPanelProps {
  accessLabel: string;
  nextStepLabel: string;
}

export function HeroPanel({ accessLabel, nextStepLabel }: HeroPanelProps) {
  return (
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">Private Membership</p>
        <span className="hero-kicker">
          <Sparkles size={15} aria-hidden="true" />
          Clean wallet checkout for private access.
        </span>
        <h1>Private exit access that feels purchased, issued, and ready to use.</h1>
        <div className="hero-inline-pills">
          <HintChip
            icon={ShieldCheck}
            label="Wallet sign-in"
            detail="Use MetaMask to sign in. Anonymous browsing is not supported."
            tone="good"
          />
          <HintChip
            icon={CreditCard}
            label="Base checkout"
            detail="Plans are purchased with wallet-based payment on Base / IVPN flow."
            tone="warm"
          />
          <HintChip
            icon={Link2}
            label="Import link"
            detail="After purchase you receive a personal subscription URL for Lokinet."
          />
        </div>
      </div>
      <div className="hero-spotlight">
        <div className="hero-spotlight-orb" />
        <article className="hero-membership-card">
          <div className="hero-membership-top">
            <IconTile icon={WalletCards} size={20} className="hero-membership-mark" />
            <span className="hero-membership-type">Saferun Access</span>
          </div>
          <div className="hero-membership-body">
            <span className="hero-membership-label">Current access</span>
            <strong>{accessLabel}</strong>
            <p>{nextStepLabel}</p>
          </div>
          <div className="hero-membership-footer">
            <span>Wallet-bound</span>
            <span>Import-ready</span>
          </div>
        </article>
        <div className="hero-stat-row">
          <article className="hero-stat-card">
            <span>Payment</span>
            <strong>Wallet on Base</strong>
          </article>
          <article className="hero-stat-card">
            <span>Delivery</span>
            <strong>Private import link</strong>
          </article>
        </div>
      </div>
    </section>
  );
}
