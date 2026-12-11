"use client";

import { House, LockKeyhole } from "lucide-react";
import Link from "next/link";

import { ModeToggle } from "./mode-toggle";
import UserMenu from "./user-menu";

export default function Header() {
  return (
    <header className="fb-header">
      <Link href="/" className="fb-brand">
        <span className="fb-brand-icon">
          <House size={20} strokeWidth={2.1} />
        </span>
        <span>
          Family<span className="fb-brand-light">Board</span>
        </span>
      </Link>
      <div className="fb-header-private">
        <LockKeyhole size={13} /> Private workspace
      </div>
      <div className="fb-header-actions">
        <ModeToggle />
        <UserMenu />
      </div>
    </header>
  );
}
