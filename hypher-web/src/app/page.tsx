import type { Metadata } from "next";
import { LandingPage } from "@/components/marketing/LandingPage";

export const metadata: Metadata = {
  title: "Hypher — Your agents check each other’s work.",
  description: "That’s where we’re going. Today, Hypher carries your decisions between Claude Code and Codex. Join the pilot.",
  openGraph: {
    title: "Hypher — Your agents check each other’s work.",
    description: "That’s where we’re going. Today, Hypher carries your decisions between Claude Code and Codex. Join the pilot.",
    images: [{ url: "/hypher-logo.svg", width: 446, height: 94, alt: "hypher" }],
  },
};

export default function Home() {
  return <LandingPage />;
}
