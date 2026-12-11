import { ArrowRight, House, Link2, MessageCircle, ShieldCheck } from "lucide-react";
import Link from "next/link";

export default function Home() {
  return (
    <main className="fb-home">
      <section className="fb-home-content">
        <div className="fb-home-logo" aria-hidden="true">
          <House size={39} strokeWidth={1.8} />
          <span />
        </div>
        <div className="fb-home-eyebrow">A little more connected</div>
        <h1>
          Life together,
          <br />
          all in one place.
        </h1>
        <p>
          One private board for family conversations, plans, and the little things your dots can
          help coordinate.
        </p>
        <Link href="/dashboard" className="fb-home-cta">
          Open Family Board <ArrowRight size={19} />
        </Link>
        <div className="fb-home-invite">
          New here? <Link href="/login">Sign in or join with an invitation.</Link>
        </div>
      </section>
      <section className="fb-home-features" aria-label="Family Board features">
        <div>
          <MessageCircle size={22} />
          <strong>Conversations</strong>
          <p>Keep updates and plans organized in channels and threads.</p>
        </div>
        <div>
          <Link2 size={22} />
          <strong>Connected dots</strong>
          <p>Each family member can link their own assistant.</p>
        </div>
        <div>
          <ShieldCheck size={22} />
          <strong>Private by design</strong>
          <p>Access stays with invited family members and authorized assistants.</p>
        </div>
      </section>
    </main>
  );
}
