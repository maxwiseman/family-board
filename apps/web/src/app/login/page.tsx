"use client";

import { House } from "lucide-react";
import { useState } from "react";

import SignInForm from "@/components/sign-in-form";
import SignUpForm from "@/components/sign-up-form";

export default function LoginPage() {
  const [showSignIn, setShowSignIn] = useState(true);

  return (
    <main className="fb-auth-page">
      <div className="fb-auth-card">
        <div className="fb-auth-mark">
          <House size={27} />
        </div>
        <p className="fb-auth-intro">A private place for you and your family.</p>
        {showSignIn ? (
          <SignInForm onSwitchToSignUp={() => setShowSignIn(false)} />
        ) : (
          <SignUpForm onSwitchToSignIn={() => setShowSignIn(true)} />
        )}
      </div>
    </main>
  );
}
