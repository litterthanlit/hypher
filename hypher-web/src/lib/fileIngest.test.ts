import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_CAPTURE_CONTENT } from "../../shared/capture";
import { extractLocalFileCapture, mergeCaptureDraft } from "./fileIngest";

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

describe("mergeCaptureDraft", () => {
  it("loads dropped text into an empty draft or appends cleanly with a blank line", () => {
    expect(mergeCaptureDraft("", ["# chat.md\n\nUse hashed tokens."])).toBe(
      "# chat.md\n\nUse hashed tokens."
    );
    expect(
      mergeCaptureDraft("Keep Pulse minimal.", ["# notes.md\n\nNever widen OAuth."])
    ).toBe("Keep Pulse minimal.\n\n# notes.md\n\nNever widen OAuth.");
  });

  it("bounds combined draft text to DEFAULT_MAX_CAPTURE_CONTENT", () => {
    const merged = mergeCaptureDraft("a".repeat(6_000), ["b".repeat(6_000)]);
    expect(merged.length).toBeLessThanOrEqual(DEFAULT_MAX_CAPTURE_CONTENT);
    expect(merged.endsWith("… [truncated]")).toBe(true);
  });
});

describe("HypherApp file-drop review gate", () => {
  it("stages extracted text files in the dump box instead of uploading them silently on drop", () => {
    const source = readFileSync(new URL("../app/app/HypherApp.tsx", import.meta.url), "utf8");
    const ingestBlock = source.slice(
      source.indexOf("const ingestLocalFiles"),
      source.indexOf("const handleAddCaptureFiles")
    );
    expect(ingestBlock).not.toContain("addQuickCapture");
    expect(source).toContain("stagedDraft");
  });
});
