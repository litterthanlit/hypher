import { SignUp } from "@clerk/nextjs";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/MarketingChrome";

export default function SignUpPage() {
  return (
    <div className="marketing-root beta-request-page">
      <MarketingHeader />
      <main className="auth-screen">
        <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" />
      </main>
      <MarketingFooter />
    </div>
  );
}
