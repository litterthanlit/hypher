import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RepoLinkView, planRepoLink } from "./RepoLink";

describe("planRepoLink", () => {
  it("accepts owner/name, an https URL, and an ssh remote, and names the same repo", () => {
    expect(planRepoLink("acme/shop")).toEqual({ ok: true, repo: "acme/shop" });
    expect(planRepoLink("https://github.com/acme/shop.git")).toEqual({ ok: true, repo: "acme/shop" });
    expect(planRepoLink("git@github.com:acme/shop.git")).toEqual({ ok: true, repo: "acme/shop" });
  });

  it("refuses an empty or malformed value before it reaches the server", () => {
    expect(planRepoLink("   ")).toEqual({ ok: false, error: "Enter a repo as owner/name or paste its GitHub URL." });
    expect(planRepoLink("just-a-name")).toEqual({ ok: false, error: "Enter a repo as owner/name or paste its GitHub URL." });
  });
});

describe("RepoLinkView", () => {
  const onLink = vi.fn(async () => ({ ok: true as const, repo: "acme/shop" }));

  it("shows the linked repo and a way to change it", () => {
    const html = renderToStaticMarkup(<RepoLinkView repo="acme/shop" onLink={onLink} />);
    expect(html).toContain("acme/shop");
    expect(html).toContain("Change");
    expect(html).not.toContain("Link a repo");
  });

  it("asks for a repo when none is linked, without opening the form", () => {
    const html = renderToStaticMarkup(<RepoLinkView repo={null} onLink={onLink} />);
    expect(html).toContain("Link a repo");
    expect(html).not.toContain("<form");
  });

  it("open form labels its field and offers the terminal route", () => {
    const html = renderToStaticMarkup(<RepoLinkView repo={null} onLink={onLink} initialOpen />);
    expect(html).toMatch(/<label[^>]*for="repo-link-input"/);
    expect(html).toContain('id="repo-link-input"');
    expect(html).toContain("hypher link");
    expect(html).toContain(">Link<");
  });
});
