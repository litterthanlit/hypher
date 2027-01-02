import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BetaRequestForm } from "./BetaRequestForm";
import { metadata } from "../app/beta/request/page";

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));

it("recruits people who review agent PRs and asks where the agents run", () => {
  const form = renderToStaticMarkup(<BetaRequestForm />);
  expect(form).toContain("pull request");
  expect(form).toContain("in the cloud");
  expect(form).toContain("verify");
  expect(form).toContain("Leave out code");
  expect(form).not.toMatch(/switch agents|switch between|re-explaining/);
  expect(metadata.description).toMatch(/review.*pull requests/);
});
