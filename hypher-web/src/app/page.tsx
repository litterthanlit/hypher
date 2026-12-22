import type { Metadata } from "next";
import { LandingPage } from "@/components/marketing/LandingPage";

export const metadata: Metadata = {
  title: "Hypher — Switch agents. Don’t start over.",
  description: "Hypher carries your decisions, the reasons and the next step between Claude Code and Codex. It doesn’t take your code. Join the pilot.",
  openGraph: {
    title: "Hypher — Switch agents. Don’t start over.",
    description: "Hypher carries your decisions, the reasons and the next step between Claude Code and Codex. It doesn’t take your code. Join the pilot.",
    images: [{ url: "/hypher-logo.svg", width: 446, height: 94, alt: "hypher" }],
  },
};

export default function Home() {
  return <LandingPage />;
}
