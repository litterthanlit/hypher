import { SignIn } from "@clerk/nextjs";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/MarketingChrome";

export default function SignInPage() {
  return (
    <div className="marketing-root beta-request-page">
      <MarketingHeader />
      <main className="auth-screen">
        <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" />
      </main>
      <MarketingFooter />
    </div>
  );
}
