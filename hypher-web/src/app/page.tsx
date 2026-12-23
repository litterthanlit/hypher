import type { Metadata } from "next";
import { LandingPage } from "@/components/marketing/LandingPage";

export const metadata: Metadata = {
  title: "Hypher — Your agents check each other’s work.",
  description: "We’re building it now. Today, Hypher carries your decisions between Claude Code and Codex. It doesn’t take your code. Join the pilot.",
  openGraph: {
    title: "Hypher — Your agents check each other’s work.",
    description: "We’re building it now. Today, Hypher carries your decisions between Claude Code and Codex. It doesn’t take your code. Join the pilot.",
    images: [{ url: "/hypher-logo.svg", width: 446, height: 94, alt: "hypher" }],
  },
};

export default function Home() {
  return <LandingPage />;
}
