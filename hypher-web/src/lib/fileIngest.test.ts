import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_CAPTURE_CONTENT } from "../../shared/capture";
import { extractLocalFileCapture } from "./fileIngest";

function mockFile(name: string, content: string) {
  return {
    name,
    size: content.length,
    text: async () => content,
  };
}

describe("extractLocalFileCapture", () => {
  it("reads markdown, txt, and cursor rule files into bounded note content", async () => {
    const res = await extractLocalFileCapture(
      mockFile("architecture.md", "Don't widen OAuth. Keep Pulse to three panels.")
    );
    expect(res).toEqual({
      kind: "note",
      content: "# architecture.md\n\nDon't widen OAuth. Keep Pulse to three panels.",
    });

    const mdc = await extractLocalFileCapture(
      mockFile("rules.mdc", "Always inspect git status before editing.")
    );
    expect(mdc).toEqual({
      kind: "note",
      content: "# rules.mdc\n\nAlways inspect git status before editing.",
    });
  });

  it("truncates oversized text files safely within DEFAULT_MAX_CAPTURE_CONTENT", async () => {
    const huge = "a".repeat(25_000);
    const res = await extractLocalFileCapture(mockFile("notes.txt", huge));
    expect(res.kind).toBe("note");
    if (res.kind === "note") {
      expect(res.content.length).toBeLessThanOrEqual(DEFAULT_MAX_CAPTURE_CONTENT);
      expect(res.content).toContain("# notes.txt");
    }
  });

  it("refuses sensitive credential filenames and secret-shaped contents before upload", async () => {
    const envRes = await extractLocalFileCapture(mockFile(".env.local", "PORT=3000"));
    expect(envRes.kind).toBe("refused");

    const secretToken = ["ghp", "_", "Zk4".repeat(12)].join("");
    const secretRes = await extractLocalFileCapture(
      mockFile("deploy-notes.md", `Use ${secretToken} for CI`)
    );
    expect(secretRes.kind).toBe("refused");
    if (secretRes.kind === "refused") {
      expect(secretRes.reason).toContain("Hypher never stores secrets");
      expect(secretRes.reason).not.toContain(secretToken);
    }
  });

  it("never ingests source code files as text dumps (honoring Never upload code)", async () => {
    const codeRes = await extractLocalFileCapture(mockFile("server.ts", "export const x = 1;"));
    expect(codeRes.kind).toBe("artifact");
  });
});
