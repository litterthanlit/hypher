import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CreateForm } from "./CreateForm";

describe("CreateForm", () => {
  it("is a labelled modal dialog", () => {
    const html = renderToStaticMarkup(<CreateForm kind="project" onSubmit={() => {}} onCancel={() => {}} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(labelledBy).toBeTruthy();
    expect(html).toContain(`<h3 id="${labelledBy}">New project</h3>`);
    expect(html).toMatch(/<input[^>]*required/);
  });
});
