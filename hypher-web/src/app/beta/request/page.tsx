import type { Metadata } from "next";
import { BetaRequestForm } from "@/components/BetaRequestForm";

export const metadata: Metadata = {
  title: "Join the pilot",
  description: "Join the Hypher pilot for builders who review AI-generated pull requests and verify fixes with a second agent.",
};

export default function BetaRequestPage() {
  return <BetaRequestForm />;
}
