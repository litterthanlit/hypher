import { describe, expect, it, vi } from "vitest";
import type { AgentEvent, AnyObject, Handoff, Project, ProjectAction, ProjectMemory } from "@/types";
import { compileBuilderBrief, compileProjectContext, compileProjectContextWithMeta, hydratePacketAgentEvents } from "./projectContext";
import { PACKET_AGENT_EVENT_FETCH_LIMIT, prioritizeAgentEventsForPacket } from "../../shared/projectMemoryGenerate";

const project: Project = {
  id: "p1",
  kind: "project",
  name: "Hypher",
  description: "Context control layer for AI builders.",
  status: "active",
  createdAt: 1,
  modifiedAt: 100,
  githubRepo: "litterthanlit/hypher",
};

const memory: ProjectMemory = {
  id: "m1",
  projectId: "p1",
  summary: "Hypher keeps AI builder agents on track by crystallizing project activity into live execution context.",
  currentGoal: "Ship the first Builder Brief workflow inside Project Pulse.",
  currentDirection: "Use the existing compiler and Project Pulse flow instead of creating duplicate context systems.",
  recentChanges: ["Project Pulse already saves handoff packets", "The protected context API route exists"],
  importantDecisions: [
    "The Builder Brief is the core product primitive.",
    "Captures are input. Crystallized Context is the product. Builder Brief is the output.",
  ],
  constraints: [
    "The compiler must remain pure and deterministic.",
    "Do not build OAuth yet.",
    "Do not introduce a new state manager unless necessary.",
  ],
  openQuestions: ["Should Do Not Do become a first-class memory field later?"],
  activeTasks: ["Rename user-facing packet language to Builder Brief"],
  blockers: ["Need compiler tests before implementation"],
  staleAssumptions: ["Agent Context Packet is still the preferred product name."],
  nextActions: [
    {
      id: "na1",
      title: "Implement Copy Builder Brief in Project Pulse",
      rationale: "This makes Hypher's context control loop agent-ready.",
      requiredContext: ["Project Pulse", "project memory", "action queue"],
      suggestedTargetTool: "Cursor",
      confidence: 0.82,
      sourceCaptureIds: ["n1", "a1"],
      status: "accepted",
      createdAt: 80,
      updatedAt: 80,
    },
  ],
  generatedAt: 90,
  sourceUpdatedAt: 80,
  model: "test",
};

const captures: AnyObject[] = [
  project,
  {
    id: "n1",
    kind: "note",
    content: "Don't build MCP yet. Builder Brief comes before delivery integrations.",
    maturity: "developing",
    projectId: "p1",
    captureType: "decision",
    pinnedAsDecision: true,
    createdAt: 50,
    modifiedAt: 70,
  },
  {
    id: "n2",
    kind: "note",
    content: "  # pasted heading\n\n\n```ts\nconst token = 'redacted';\n```  ",
    maturity: "fleeting",
    projectId: "p1",
    createdAt: 40,
    modifiedAt: 60,
  },
  {
    id: "n-stale",
    kind: "note",
    content: "Treat Agent Context Packet as the permanent product name.",
    maturity: "fleeting",
    projectId: "p1",
    stale: true,
    createdAt: 30,
    modifiedAt: 55,
  },
  {
    id: "a1",
    kind: "artifact",
    name: "Project Pulse mock",
    type: "image",
    projectId: "p1",
    createdAt: 40,
    modifiedAt: 50,
  },
];

const actions: ProjectAction[] = [
  {
    id: "pa1",
    userId: "u1",
    projectId: "p1",
    title: "Add Builder Brief compiler tests",
    status: "accepted",
    sourceType: "manual",
    createdAt: 70,
    updatedAt: 70,
  },
  {
    id: "pa2",
    userId: "u1",
    projectId: "p1",
    title: "Old dismissed action",
    status: "dismissed",
    sourceType: "manual",
    createdAt: 20,
    updatedAt: 20,
  },
];

const agentEvents: AgentEvent[] = [
  {
    id: "e1",
    userId: "u1",
    projectId: "p1",
    source: "codex",
    kind: "handoff",
    title: "Current build audited",
    body: "Found existing compiler, Project Pulse copy flow, protected context API, and MCP context tool.",
    suggestedActions: ["Adapt compiler instead of duplicating it"],
    status: "new",
    createdAt: 95,
  },
];

const handoffs: Handoff[] = [
  {
    id: "h1",
    userId: "u1",
    projectId: "p1",
    generatedAt: 85,
    targetTool: "Cursor",
    packetContent: "# Old packet",
    sourceCaptures: ["n1"],
    requestedTask: "Ship Copy Agent Context v1",
    status: "used",
  },
];

describe("compileBuilderBrief", () => {
  it("builds Builder Brief v2 as an agent-ready context packet", () => {
    const packet = compileBuilderBrief({
      project,
      memory: {
        ...memory,
        activeTasks: ["Milestone: Builder Brief v2 beta", ...(memory.activeTasks ?? [])],
      },
      captures,
      actions,
      agentEvents,
      handoffs,
      generatedAt: 123,
    });

    const sections = [
      "# Builder Brief: Hypher",
      "## Project identity",
      "## Goal / direction",
      "## Recent changes",
      "## Active decisions",
      "## Open questions / blockers",
      "## Action queue",
      "## Agent instructions",
      "## Source/context hygiene",
    ];

    const indexes = sections.map((section) => packet.indexOf(section));
    expect(indexes.every((index) => index >= 0)).toBe(true);
    expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
    expect(packet).toContain("- Project name: Hypher");
    expect(packet).toContain("- Active milestone: Builder Brief v2 beta");
    expect(packet).toContain("- [capture:decision] Don't build MCP yet. Builder Brief comes before delivery integrations.");
    expect(packet).toContain("- [agent:codex/handoff] Current build audited.");
    expect(packet).toContain("- [handoff:Cursor/used] Previous Cursor brief was used: Ship Copy Agent Context v1.");
    expect(packet).toContain("- Freshness timestamp: 1970-01-01T00:00:00.123Z");
    expect(packet).toContain("- Compact mode: off");
  });

  it("builds the Builder Brief sections in a fixed order", () => {
    const packet = compileBuilderBrief({
      project,
      memory,
      captures,
      actions,
      agentEvents,
      handoffs,
      generatedAt: 123,
    });

    const sections = [
      "# Builder Brief: Hypher",
      "## Project identity",
      "## Goal / direction",
      "## Recent changes",
      "## Active decisions",
      "## Open questions / blockers",
      "## Action queue",
      "## Agent instructions",
      "## Source/context hygiene",
    ];

    const indexes = sections.map((section) => packet.indexOf(section));
    expect(indexes.every((index) => index >= 0)).toBe(true);
    expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
  });

  it("renders crystallized project state and anti-drift instructions", () => {
    const packet = compileBuilderBrief({
      project,
      memory,
      captures,
      actions,
      agentEvents,
      handoffs,
      generatedAt: 123,
    });

    expect(packet).toContain("- Short summary: Current build audited");
    expect(packet).toContain("Ship the first Builder Brief workflow inside Project Pulse.");
    expect(packet).toContain("Implement Copy Builder Brief in Project Pulse");
    expect(packet).toContain("- Next action: [next:accepted] Implement Copy Builder Brief in Project Pulse");
    expect(packet).toContain("- [memory:decision/inferred] The Builder Brief is the core product primitive.");
    expect(packet).toContain("- [capture:decision] Don't build MCP yet. Builder Brief comes before delivery integrations.");
    expect(packet).toContain("- [memory:constraint/inferred] The compiler must remain pure and deterministic.");
    expect(packet).toContain("- [memory:constraint/inferred] Do not build OAuth yet.");
    expect(packet).toContain("- [memory:constraint/inferred] Do not introduce a new state manager unless necessary.");
    expect(packet).toContain("- [memory:recent_change/inferred] Project Pulse already saves handoff packets");
    expect(packet).toContain("- [action:accepted] Add Builder Brief compiler tests");
    expect(packet).toContain("- [memory:stale_assumption/inferred] Do not assume: Agent Context Packet is still the preferred product name.");
    expect(packet).toContain("- [criteria] Current Task is completed or clearly blocked with reasons.");
    expect(packet).toContain("- [handoff:Cursor/used] Previous Cursor brief was used: Ship Copy Agent Context v1.");
    expect(packet).not.toContain("Old dismissed action");
  });

  it("keeps output deterministic and compatible with compileProjectContext", () => {
    const params = {
      project,
      memory,
      captures,
      actions,
      agentEvents,
      handoffs,
      generatedAt: 123,
    };

    expect(compileBuilderBrief(params)).toBe(compileBuilderBrief(params));
    expect(compileProjectContext(params)).toBe(compileBuilderBrief(params));
  });

  it("defaults freshness timestamp from sources instead of wall clock time", () => {
    try {
      vi.useFakeTimers();
      vi.setSystemTime(1_000);
      const first = compileBuilderBrief({ project, memory, captures, actions, agentEvents, handoffs });
      vi.setSystemTime(9_000);
      const second = compileBuilderBrief({ project, memory, captures, actions, agentEvents, handoffs });

      expect(first).toBe(second);
      expect(first).toContain("- Freshness timestamp: 1970-01-01T00:00:00.100Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses clear empty states when optional data is missing", () => {
    const packet = compileBuilderBrief({
      project: { ...project, description: "" },
      captures: [],
      actions: [],
      agentEvents: [],
      generatedAt: 123,
    });

    expect(packet).toContain("# Builder Brief: Hypher");
    expect(packet).toContain("No short summary captured yet.");
    expect(packet).toContain("No product direction captured yet.");
    expect(packet).toContain("No current task captured yet.");
    expect(packet).toContain("- No active tasks recorded yet.");
    expect(packet).toContain("- No accepted decisions captured yet.");
    expect(packet).toContain("- No constraints recorded yet.");
    expect(packet).toContain("- No explicit Do Not Do items recorded yet.");
    expect(packet).toContain("- No recent changes captured yet.");
    expect(packet).toContain("- No unresolved questions captured yet.");
    expect(packet).toContain("- No agent warnings recorded yet.");
    expect(packet).toContain("- No task-specific acceptance criteria recorded yet.");
    expect(packet).toContain("- No handoff notes recorded yet.");
    expect(packet).toContain("- Target tool: Cursor");
    expect(packet).not.toContain("Target tool: ChatGPT");
    expect(packet).not.toContain("Paste this");
    expect(packet).not.toContain("paste this into ChatGPT");
  });

  it("defaults the inferred target tool to Cursor instead of ChatGPT", () => {
    const result = compileProjectContextWithMeta({
      project: { ...project, description: "" },
      captures: [],
      actions: [],
      agentEvents: [],
      task: "Think through the next milestone",
      generatedAt: 123,
    });

    expect(result.targetTool).toBe("Cursor");
    expect(result.packet).toContain("- Target tool: Cursor");
    expect(result.packet).not.toContain("Target tool: ChatGPT");
    expect(result.packet).not.toContain("Paste this Builder Brief");
    expect(result.packet).not.toContain("paste this into ChatGPT");
    expect(result.packet).not.toContain("keyboard tour");
    expect(result.packet).not.toContain("digest teaser");
    expect(result.packet).not.toContain("sample daily digest");
    expect(result.packet).toMatch(/^# Builder Brief: Hypher/m);
  });

  it("does not treat a Hypher merge-PR next move as a GitHub-tool session", () => {
    const result = compileProjectContextWithMeta({
      project: { ...project, description: "" },
      memory: {
        ...memory,
        nextActions: [{
          id: "na-merge",
          title: "Merge PR 62 and deploy Convex so production memory and packet compile drop the dump echo",
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested",
          createdAt: 123,
          updatedAt: 123,
        }],
      },
      captures: [],
      actions: [],
      agentEvents: [],
      generatedAt: 123,
    });

    expect(result.targetTool).toBe("Cursor");
    expect(result.packet).toContain("- Target tool: Cursor");
    expect(result.packet).not.toContain("- Target tool: GitHub");
  });

  it("still infers ChatGPT when the task names it, without wrapping the packet as a paste recipe", () => {
    const result = compileProjectContextWithMeta({
      project,
      captures: [],
      actions: [],
      agentEvents: [],
      task: "Draft a ChatGPT connector prompt",
      generatedAt: 123,
    });

    expect(result.targetTool).toBe("ChatGPT");
    expect(result.packet).toContain("- Target tool: ChatGPT");
    expect(result.packet).not.toContain("Paste this");
    expect(result.packet).not.toContain("paste this into ChatGPT");
    expect(result.packet).toMatch(/^# Builder Brief: Hypher/m);
  });

  it("puts unanswered agent questions under Unresolved questions", () => {
    const packet = compileBuilderBrief({
      project,
      memory: { ...memory, openQuestions: [] },
      captures,
      actions,
      agentEvents: [{
        id: "q1",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "question",
        title: "Should failing CI land in Pulse?",
        body: "The thin GitHub loop should ask a human.",
        status: "new",
        createdAt: 200,
      }],
      generatedAt: 123,
    });

    expect(packet).toContain("- [agent:cursor/question] Should failing CI land in Pulse?");
  });

  it("applies item limits and keeps raw captures from overwhelming crystallized state", () => {
    const noisyCaptures = Array.from({ length: 8 }, (_, index): AnyObject => ({
      id: `n-${index}`,
      kind: "note",
      content: `Raw capture ${index}`,
      maturity: "fleeting",
      projectId: "p1",
      createdAt: index,
      modifiedAt: index,
    }));

    const packet = compileBuilderBrief({
      project,
      memory,
      captures: noisyCaptures,
      actions,
      agentEvents,
      limits: { captures: 2, decisions: 1, constraints: 2, actions: 1 },
      generatedAt: 123,
    });

    expect(packet).toContain("- [memory:decision/inferred] The Builder Brief is the core product primitive.");
    expect(packet).toContain("- [capture:note] Raw capture 7");
    expect(packet).toContain("- [capture:note] Raw capture 6");
    expect(packet).not.toContain("Raw capture 5");
    expect(packet).not.toContain("Raw capture 0");
    expect(packet).toContain("- [action:accepted] Add Builder Brief compiler tests");
    expect(packet).toContain("- Compact mode: on");
  });

  it("normalizes messy markdown content without leaking private ids", () => {
    const packet = compileBuilderBrief({
      project: {
        ...project,
        description: "Line one\n\n```secret-ish block```\n# pasted heading",
      },
      memory: {
        ...memory,
        summary: "",
        importantDecisions: ["  # Customer pasted heading\n\n\n```ts\nconst token = 'redacted';\n```  "],
        constraints: ["  Keep   whitespace\n\nreadable.  "],
      },
      captures: [captures[1]],
      actions,
      agentEvents: [],
      generatedAt: 123,
    });

    expect(packet).toContain("Line one ```secret-ish block``` # pasted heading");
    expect(packet).toContain("- [memory:decision/inferred] # Customer pasted heading ```ts const token = 'redacted'; ```");
    expect(packet).toContain("- [memory:constraint/inferred] Keep whitespace readable.");
    expect(packet).not.toContain("internal-note-id");
    expect(packet).not.toContain("action-secret-id");
    expect(packet).not.toContain("event-secret-id");
    expect(packet).not.toContain("user-secret-id");
  });

  it("returns source metadata and excludes stale, archived, and explicitly excluded captures", () => {
    const result = compileProjectContextWithMeta({
      project,
      memory,
      captures: [
        captures[1],
        { ...captures[2], excludeFromPackets: true },
        { ...captures[3], stale: true },
        {
          id: "n-archived",
          kind: "note",
          content: "Old irrelevant capture",
          maturity: "fleeting",
          projectId: "p1",
          captureStatus: "archived",
          createdAt: 1,
          modifiedAt: 1,
        },
      ],
      actions,
      agentEvents,
      generatedAt: 123,
    });

    expect(result.sourceCaptureIds).toEqual(["n1"]);
    expect(result.excludedSourceCaptureIds).toEqual(["n2", "n-stale", "n-archived"]);
    expect(result.targetTool).toBe("Cursor");
    expect(result.requestedTask).toBe("Implement Copy Builder Brief in Project Pulse");
    expect(result.packet).toContain("# Builder Brief: Hypher");
  });

  it("includes returned agent output in handoff notes without dumping the full result", () => {
    const longReturnedOutput = `Implemented the Copy Builder Brief button and tests. ${"Detailed log line. ".repeat(80)}`;
    const packet = compileBuilderBrief({
      project,
      memory,
      captures,
      actions,
      agentEvents: [],
      handoffs: [
        {
          ...handoffs[0]!,
          returnedAgentOutput: longReturnedOutput,
          userNotes: "Use this result as recent progress in the next Builder Brief.",
        },
      ],
      generatedAt: 123,
    });

    expect(packet).toContain("- [handoff:Cursor/result] Agent result from previous Cursor brief: Implemented the Copy Builder Brief button and tests.");
    expect(packet).toContain("- [handoff:Cursor/result] User note on previous Cursor brief: Use this result as recent progress in the next Builder Brief.");
    expect(packet).not.toContain("Detailed log line. Detailed log line. Detailed log line. Detailed log line. Detailed log line.");
  });

  it("renders accepted crystallized memory fields in Builder Brief sections", () => {
    const packet = compileBuilderBrief({
      project,
      memory: {
        ...memory,
        constraints: [
          ...(memory.constraints ?? []),
          "Do not silently mutate durable state.",
        ],
        acceptanceCriteria: ["Accepted suggestions appear in future Builder Briefs."],
        agentWarnings: ["Watch for duplicate accepted suggestions."],
        handoffNotes: ["A returned agent result was accepted into project memory."],
      },
      captures,
      actions,
      agentEvents: [],
      handoffs: [],
      generatedAt: 123,
    });

    expect(packet).toContain("- [memory:constraint/inferred] Do not silently mutate durable state.");
    expect(packet).toContain("- [memory:acceptance_criterion/inferred] Accepted suggestions appear in future Builder Briefs.");
    expect(packet).toContain("- [memory:agent_warning/inferred] Watch for duplicate accepted suggestions.");
    expect(packet).toContain("- [memory:handoff_note/inferred] A returned agent result was accepted into project memory.");
    expect(packet).not.toContain("Unaccepted suggestion");
  });

  it("keeps stale and excluded accepted crystallized memory out of Builder Briefs", () => {
    const packet = compileBuilderBrief({
      project,
      memory: {
        ...memory,
        importantDecisions: [
          "Decision: keep active memory.",
          "Decision: stale memory should not guide agents.",
        ],
        constraints: [
          "Keep the compiler deterministic.",
          "Do not use stale delivery advice.",
        ],
        acceptanceCriteria: [
          "Active criteria stay visible.",
          "Excluded criteria should not appear.",
        ],
        agentWarnings: [
          "Watch active warning.",
          "Watch stale warning.",
        ],
        handoffNotes: [
          "Active handoff note.",
          "Excluded handoff note.",
        ],
        acceptedCrystallizedSuggestions: [
          {
            kind: "decision",
            text: "Decision: stale memory should not guide agents.",
            sourceType: "capture",
            sourceId: "capture-stale",
            suggestionId: "suggestion-stale-decision",
            createdAt: 10,
            status: "stale",
            updatedAt: 20,
          },
          {
            kind: "do_not_do",
            text: "Do not use stale delivery advice.",
            sourceType: "capture",
            sourceId: "capture-excluded",
            suggestionId: "suggestion-excluded-do-not-do",
            createdAt: 10,
            status: "excluded",
            updatedAt: 20,
          },
          {
            kind: "acceptance_criterion",
            text: "Excluded criteria should not appear.",
            sourceType: "user_note",
            sourceId: "handoff-2",
            suggestionId: "suggestion-excluded-criteria",
            createdAt: 10,
            status: "excluded",
            updatedAt: 20,
          },
          {
            kind: "agent_warning",
            text: "Watch stale warning.",
            sourceType: "returned_agent_output",
            sourceId: "handoff-3",
            suggestionId: "suggestion-stale-warning",
            createdAt: 10,
            status: "stale",
            updatedAt: 20,
          },
          {
            kind: "handoff_note",
            text: "Excluded handoff note.",
            sourceType: "user_note",
            sourceId: "handoff-4",
            suggestionId: "suggestion-excluded-note",
            createdAt: 10,
            status: "excluded",
            updatedAt: 20,
          },
          {
            kind: "constraint",
            text: "Accepted source metadata still renders when the string array is missing.",
            sourceType: "capture",
            sourceId: "capture-active",
            suggestionId: "suggestion-active-constraint",
            createdAt: 10,
            status: "active",
            updatedAt: 20,
          },
        ],
      },
      captures,
      actions,
      agentEvents: [],
      handoffs: [],
      generatedAt: 123,
    });

    expect(packet).toContain("- [memory:decision/inferred] Decision: keep active memory.");
    expect(packet).toContain("- [memory:constraint/inferred] Keep the compiler deterministic.");
    expect(packet).toContain("- [memory:acceptance_criterion/inferred] Active criteria stay visible.");
    expect(packet).toContain("- [memory:agent_warning/inferred] Watch active warning.");
    expect(packet).toContain("- [memory:handoff_note/inferred] Active handoff note.");
    expect(packet).toContain("- [accepted memory:constraint] Accepted source metadata still renders when the string array is missing.");
    expect(packet).not.toContain("stale memory should not guide agents");
    expect(packet).not.toContain("Do not use stale delivery advice");
    expect(packet).not.toContain("Excluded criteria should not appear");
    expect(packet).not.toContain("Watch stale warning");
    expect(packet).not.toContain("Excluded handoff note");
  });

  it("puts the last product handoff first in Recent changes and lists each do-not once", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const packet = compileBuilderBrief({
      project,
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "Dogfood dump on the real hypher project.",
        currentDirection: "Dogfood dump on the real hypher project.",
        recentChanges: [dump, "note got thicker. dumped on the real hypher project."],
        constraints: ["Do not: invent dumps, gate bind on a github token, or treat try hypher as the home."],
        handoffNotes: [dump],
        nextActions: [{
          id: "echo",
          title: "Continue: Dogfood dump on the real hypher project.",
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested",
          createdAt: 80,
          updatedAt: 80,
        }],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [{
        id: "session-2",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "handoff",
        title: "Keep dump echo out of identity",
        body: "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Next move: keep the packet warmer than PRODUCT.md.",
        suggestedActions: ["Keep the packet warmer than PRODUCT.md"],
        status: "reviewed",
        createdAt: 200,
      }],
      generatedAt: 200,
    });

    const recentSection = packet.split("## Recent changes")[1]?.split("##")[0] ?? "";
    const firstBullet = recentSection.split("\n").find((line) => line.startsWith("- ["));
    expect(firstBullet).toMatch(/Keep dump echo out of identity/);
    expect(recentSection).not.toMatch(/Dogfood dump on the real hypher project/);
    expect(packet).not.toMatch(/Continue: Make Hypher the default project-memory packet/);
    expect(packet).not.toMatch(/Continue: Dogfood dump on the real hypher project/);
    const constraintSection = packet.split("### Important constraints")[1]?.split("##")[0] ?? "";
    expect(constraintSection).toMatch(/Do not widen OAuth/);
    expect(constraintSection).toMatch(/Pulse stays three panels/);
    expect(constraintSection).toMatch(/Do not rebuild the canvas/);
    expect(constraintSection.match(/Do not widen OAuth/g)?.length).toBe(1);
    expect(constraintSection.match(/Pulse stays three panels/g)?.length).toBe(1);
    expect(constraintSection.match(/Do not rebuild the canvas/g)?.length).toBe(1);
    expect(recentSection).not.toMatch(/\.\.\./);
    expect(packet).toMatch(/- Short summary: Keep dump echo out of identity/);
    expect(packet).toMatch(/Next: Keep the packet warmer than PRODUCT.md/);
  });

  it("replaces sticky dump identity after the dump capture rolls off the packet window", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const newerCaptures = Array.from({ length: 5 }, (_, index): AnyObject => ({
      id: `n-new-${index}`,
      kind: "note",
      content: `Later note ${index}`,
      maturity: "fleeting",
      projectId: "p1",
      createdAt: 100 + index,
      modifiedAt: 400 + index,
    }));
    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "Dogfood dump on the real hypher project.",
        currentDirection: "Dogfood dump on the real hypher project.",
        constraints: ["Do not invent dumps"],
        nextActions: [{
          id: "echo",
          title: "Continue: Dogfood dump on the real hypher project.",
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested",
          createdAt: 80,
          updatedAt: 80,
        }],
      },
      captures: newerCaptures,
      actions: [],
      agentEvents: [{
        id: "session-2",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "handoff",
        title: "Bare PR no longer reroutes the Hypher brief to GitHub",
        body: "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Product: dump → one note agents read → writeback. Next: merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo.",
        suggestedActions: ["Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo"],
        status: "reviewed",
        createdAt: 900,
      }],
      generatedAt: 900,
    });

    expect(packet).toMatch(/- Short summary: Bare PR no longer reroutes the Hypher brief to GitHub/);
    expect(packet).not.toMatch(/- Short summary: Dogfood dump/);
    expect(packet).toMatch(/Product: dump → one note agents read → writeback/);
    expect(packet).toMatch(/Do not widen OAuth/);
    expect(packet).toContain("- Target tool: Cursor");
  });

  it("replaces a stored dump headline when a product handoff exists", () => {
    const headline =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback.";
    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: headline,
        currentGoal: "",
        currentDirection: "",
      },
      captures: Array.from({ length: 5 }, (_, index): AnyObject => ({
        id: `n-new-${index}`,
        kind: "note",
        content: `Later note ${index}`,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 100 + index,
        modifiedAt: 400 + index,
      })),
      actions: [],
      agentEvents: [{
        id: "session-2",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "handoff",
        title: "Last-handoff identity always wins at packet compile",
        body: "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.",
        suggestedActions: ["Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo"],
        status: "reviewed",
        createdAt: 900,
      }],
      generatedAt: 900,
    });

    expect(packet).toMatch(/- Short summary: Last-handoff identity always wins at packet compile/);
    expect(packet).not.toMatch(/- Short summary: Dogfood dump/);
    expect(packet).toContain("- Target tool: Cursor");
  });

  it("compiles the 2026-09-06 production memory shape without dump echo or 180-char mush", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const latestTitle = "Bare PR no longer reroutes the Hypher brief to GitHub";
    const latestBody = [
      "PR 62 commit ea30126 on litterthanlit/hypher, branch cursor/agent-context-packet-d1ed.",
      "Live get_project_context labeled Merge PR 62 as Target tool GitHub because inferTargetTool matched bare PR.",
      "GitHub is a signal, not the agent door. Cursor is the door.",
      "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.",
      "Next: merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo.",
    ].join(" ");
    const mashedLatest =
      "Bare PR no longer reroutes the Hypher brief to GitHub. PR 62 commit ea30126 on litterthanlit/hypher, branch cursor/agent-context-packet-d1ed. Live get_project_context labeled Merg...";
    const mashedOlder =
      "Receipt memory stores writeback titles instead of 180-char mush. PR 62 commit 511462e on litterthanlit/hypher, branch cursor/agent-context-packet-d1ed. Durable receipt memory now....";
    const nextMove = "Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo";
    const compiled = compileProjectContextWithMeta({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "",
        currentDirection: "",
        recentChanges: [mashedLatest, mashedOlder],
        constraints: [
          "Do not invent dumps",
          "Do not gate bind on a github token",
          "Do not treat try hypher as the home",
        ],
        handoffNotes: [mashedLatest, mashedOlder],
        nextActions: [{
          id: "na",
          title: nextMove,
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested",
          createdAt: 900,
          updatedAt: 900,
        }],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [
        {
          id: "latest",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: latestTitle,
          body: latestBody,
          suggestedActions: [nextMove],
          status: "reviewed",
          createdAt: 900,
        },
        {
          id: "older",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Dump reprints no longer crowd Recent changes or constraints",
          body: "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Next move: keep the packet warmer than PRODUCT.md.",
          suggestedActions: ["Keep the packet warmer than PRODUCT.md"],
          status: "reviewed",
          createdAt: 800,
        },
      ],
      generatedAt: 900,
    });
    const packet = compiled.packet;

    expect(compiled.targetTool).toBe("Cursor");
    expect(packet).toContain("- Target tool: Cursor");
    expect(packet).not.toContain("- Target tool: GitHub");
    expect(packet).toMatch(/- Short summary: Bare PR no longer reroutes the Hypher brief to GitHub/);
    expect(packet).not.toMatch(/- Short summary: Dogfood dump/);
    expect(packet).toMatch(/Trying to become: Session 2 should start warm/);
    expect(packet).not.toMatch(/Trying to become: .*Merge PR 62/i);
    expect(packet).toMatch(/Product: dump → one note agents read → writeback/);
    expect(packet).toContain(`- Next action: [next:suggested] ${nextMove}`);
    expect(packet).toContain("- Compact mode: off");
    expect(packet).not.toMatch(/Continue: Dogfood dump/);
    expect(packet).not.toMatch(/no toke\.\.\./);
    expect(packet).not.toMatch(/reprin\.\.\./);
    expect(packet).not.toMatch(/butto\.\.\./);
    expect(packet).not.toMatch(/now\.\.\.\./);
    expect(packet).not.toMatch(/wri\.\.\./);
    expect(packet).not.toMatch(/Merg\.\.\./);
    const recentSection = packet.split("## Recent changes")[1]?.split("##")[0] ?? "";
    const firstBullet = recentSection.split("\n").find((line) => line.startsWith("- ["));
    expect(firstBullet).toMatch(/Bare PR no longer reroutes the Hypher brief to GitHub/);
    expect(recentSection).not.toMatch(/Dogfood dump on the real hypher project/);
    expect(recentSection).not.toMatch(/\.\.\./);
    const constraintSection = packet.split("### Important constraints")[1]?.split("##")[0] ?? "";
    expect(constraintSection).toMatch(/Do not widen OAuth/);
    expect(constraintSection).toMatch(/Pulse stays three panels/);
    expect(constraintSection).toMatch(/Do not rebuild the canvas/);
    expect(constraintSection).toMatch(/Do not invent dumps/);
    expect(constraintSection.match(/Do not widen OAuth/g)?.length).toBe(1);
    expect(constraintSection.match(/Pulse stays three panels/g)?.length).toBe(1);
    expect(constraintSection.match(/Do not rebuild the canvas/g)?.length).toBe(1);
    expect(constraintSection.match(/Do not invent dumps/g)?.length).toBe(1);
    expect(constraintSection).not.toMatch(/\.\.\./);
    const notes = packet.split("### Handoff notes")[1] ?? "";
    expect(notes).toMatch(/Bare PR no longer reroutes the Hypher brief to GitHub/);
    expect(notes).not.toMatch(/reprin\.\.\./);
    expect(notes).not.toMatch(/no toke\.\.\./);
    expect(notes).not.toMatch(/now\.\.\.\./);
  });

  it("does not list product handoffs under Needs review", () => {
    const packet = compileBuilderBrief({
      project,
      memory,
      captures: [],
      actions: [],
      agentEvents: [
        {
          id: "handoff-new",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Dump-only constraints keep packet slots",
          body: "Do not merge until reviewed.",
          status: "new",
          createdAt: 90,
        },
        {
          id: "question-new",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "question",
          title: "Should the brief wait for review before naming a next merge?",
          body: "Accept stays for questions.",
          status: "new",
          createdAt: 91,
        },
      ],
      generatedAt: 91,
    });
    const reviewSection = packet.split("### Needs review")[1]?.split("###")[0] ?? "";
    expect(reviewSection).toMatch(/Should the brief wait for review before naming a next merge/);
    expect(reviewSection).not.toMatch(/Dump-only constraints keep packet slots/);
    expect(reviewSection).not.toMatch(/needs-review.*handoff/i);
  });

  it("does not tell the next agent to merge when the brief says do not merge until reviewed", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const merge = "Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo";
    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "",
        currentDirection: "",
        importantDecisions: [],
        nextActions: [{
          id: "na",
          title: merge,
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested",
          createdAt: 900,
          updatedAt: 900,
        }],
        activeTasks: [merge],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [{
        id: "latest",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "handoff",
        title: "Wait-for-review next when merge is locked",
        body: "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Do not merge until reviewed.",
        suggestedActions: [merge],
        status: "new",
        createdAt: 900,
      }],
      generatedAt: 900,
    });
    expect(packet).toMatch(/- Short summary: Wait-for-review next when merge is locked/);
    expect(packet).toMatch(/- Current state: Wait-for-review next when merge is locked/);
    expect(packet).not.toMatch(/- Current state:.*Dogfood dump/);
    expect(packet).not.toMatch(/- Current state:.*Product: dump/);
    expect(packet).toMatch(/Do not merge until reviewed/);
    expect(packet).not.toMatch(/- Next action:.*Merge PR 62/i);
    expect(packet).not.toMatch(/- Work on:.*Merge PR 62/i);
    expect(packet).not.toMatch(/Next: Merge PR 62/);
    expect(packet).toMatch(/- Next action: \[next:suggested\] Wait for review before merging PR 62/);
    expect(packet).toMatch(/- Work on: Wait for review before merging PR 62/);
    const taskSection = packet.split("### Active tasks")[1]?.split("- Suggested next move:")[0] ?? "";
    expect(taskSection).not.toMatch(/Merge PR 62/);
    expect(taskSection).toMatch(/Wait for review before merging PR 62/);
    const reviewSection = packet.split("### Needs review")[1]?.split("###")[0] ?? "";
    expect(reviewSection).not.toMatch(/Wait-for-review next when merge is locked/);
  });

  it("compiles today's live production shape: last-handoff identity, product aim, compiled decisions, merge lock honored", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const latestTitle = "Dump-only constraints keep packet slots";
    const nextMove = "Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo";
    const latestBody = "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Do not merge until reviewed.";
    const mashedSticky =
      "Sticky dump identity dies after the dump capture rolls off. PR 62 commit f065324 on litterthanlit/hypher, branch cursor/agent-context-packet-d1ed. Sticky dump summary stayed usabl...";
    const mashedBare =
      "Bare PR no longer reroutes the Hypher brief to GitHub. PR 62 commit ea30126 on litterthanlit/hypher, branch cursor/agent-context-packet-d1ed. Live get_project_context labeled Merg...";
    const mashedReceipt =
      "Receipt memory stores writeback titles instead of 180-char mush. PR 62 commit 511462e on litterthanlit/hypher, branch cursor/agent-context-packet-d1ed. Durable receipt memory now....";
    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "",
        currentDirection: "",
        importantDecisions: [],
        openQuestions: [],
        blockers: [],
        staleAssumptions: [],
        recentChanges: [
          "Packet current state leads Recent changes. Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.",
          `${latestTitle}. Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.`,
          mashedSticky,
          mashedBare,
          mashedReceipt,
        ],
        constraints: [
          "Do not invent dumps",
          "Do not gate bind on a github token",
          "Do not treat try hypher as the home",
        ],
        handoffNotes: [
          "Packet current state leads Recent changes. Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.",
          `${latestTitle}. Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.`,
          mashedSticky,
          mashedBare,
        ],
        activeTasks: [
          nextMove,
          "Merge PR 62 and deploy Convex so production memory and packet compile drop the dump echo",
        ],
        nextActions: [
          {
            id: "continue",
            title: "Continue: Dogfood dump on the real hypher project.",
            rationale: "Compiled from the latest dump or writeback.",
            status: "suggested",
            createdAt: 950,
            updatedAt: 950,
          },
          {
            id: "dump-next",
            title: "confirm silent synthesis thickened this note without a generate button",
            rationale: "Compiled from the latest dump or writeback.",
            status: "suggested",
            createdAt: 940,
            updatedAt: 940,
          },
          {
            id: "na1",
            title: nextMove,
            rationale: "Compiled from the latest dump or writeback.",
            status: "suggested",
            createdAt: 900,
            updatedAt: 900,
          },
          {
            id: "na2",
            title: "Merge PR 62 and deploy Convex so production memory and packet compile drop the dump echo",
            rationale: "Compiled from the latest dump or writeback.",
            status: "suggested",
            createdAt: 800,
            updatedAt: 800,
          },
          {
            id: "na3",
            title: "Merge PR 62 and deploy Convex so production memory drops the dogfood dump echo",
            rationale: "Compiled from the latest dump or writeback.",
            status: "suggested",
            createdAt: 700,
            updatedAt: 700,
          },
        ],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [
        {
          id: "replace-identity",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Changelog titles do not replace identity",
          body: latestBody,
          status: "reviewed",
          createdAt: 1400,
        },
        {
          id: "fetch-window",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Changelog titles leave the fetch window",
          body: latestBody,
          status: "reviewed",
          createdAt: 1300,
        },
        {
          id: "leads-recent",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Packet current state leads Recent changes",
          body: latestBody,
          status: "reviewed",
          createdAt: 1200,
        },
        {
          id: "changelog",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Changelog titles do not fill Accepted memory",
          body: latestBody,
          status: "reviewed",
          createdAt: 1100,
        },
        {
          id: "dump-compile",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Suggested next move is Start with, not dump compile",
          body: latestBody,
          status: "reviewed",
          createdAt: 1050,
        },
        {
          id: "packet-state",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Packet current state is last-handoff",
          body: latestBody,
          status: "reviewed",
          createdAt: 1000,
        },
        {
          id: "latest",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: latestTitle,
          body: latestBody,
          suggestedActions: [nextMove],
          status: "reviewed",
          createdAt: 900,
        },
        {
          id: "wait-lock",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Wait-for-review next when merge is locked",
          body: latestBody,
          status: "reviewed",
          createdAt: 870,
        },
        {
          id: "merge-lock",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Merge lock beats Merge PR next move",
          body: latestBody,
          status: "reviewed",
          createdAt: 860,
        },
        {
          id: "bare-pr",
          userId: "u1",
          projectId: "p1",
          source: "cursor",
          kind: "handoff",
          title: "Bare PR no longer reroutes the Hypher brief to GitHub",
          body: "GitHub is a signal, not the agent door. Cursor is the door. Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas.",
          suggestedActions: ["Merge PR 62 and deploy Convex so production memory and packet compile drop the dump echo"],
          status: "reviewed",
          createdAt: 800,
        },
      ],
      generatedAt: 1200,
    });

    expect(packet).toMatch(/- Short summary: Wait-for-review next when merge is locked/);
    expect(packet).not.toMatch(/- Short summary: Dogfood dump/);
    expect(packet).not.toMatch(/- Short summary: Changelog titles/);
    expect(packet).not.toMatch(/- Short summary: Suggested next move is Start with/);
    expect(packet).not.toMatch(/- Short summary: Dump-only constraints keep packet slots/);
    expect(packet).not.toMatch(/- Short summary: Packet current state/);
    expect(packet).toMatch(/- Current state: Wait-for-review next when merge is locked/);
    const recentSection = packet.split("## Recent changes")[1]?.split("##")[0] ?? "";
    const firstBullet = recentSection.split("\n").find((line) => line.startsWith("- ["));
    expect(firstBullet).toMatch(/Wait-for-review next when merge is locked/);
    expect(recentSection).not.toMatch(/Changelog titles/);
    expect(recentSection).not.toMatch(/Packet current state/);
    expect(recentSection).not.toMatch(/Suggested next move is Start with/);
    expect(recentSection).not.toMatch(/Dump-only constraints keep packet slots/);
    expect(recentSection).not.toMatch(/Merge lock beats Merge PR/);
    const notes = packet.split("### Handoff notes")[1] ?? "";
    expect(notes).toMatch(/Wait-for-review next when merge is locked/);
    expect(notes).not.toMatch(/Changelog titles/);
    expect(notes).not.toMatch(/Packet current state/);
    expect(notes).not.toMatch(/Dump-only constraints keep packet slots/);
    expect(packet).not.toMatch(/- Current state:.*Dogfood dump/);
    expect(packet).not.toMatch(/- Current state: active - Product: dump/);
    expect(packet).toMatch(/Trying to become: Session 2 should start warm/);
    expect(packet).not.toMatch(/Trying to become: .*Merge PR 62/i);
    expect(packet).toMatch(/Product: dump → one note agents read → writeback/);
    expect(packet).not.toMatch(/- Next action:.*Merge PR 62/i);
    expect(packet).not.toMatch(/- Work on:.*Merge PR 62/i);
    expect(packet).not.toMatch(/Next: Merge PR 62/);
    expect(packet).toMatch(/- Next action: \[next:suggested\] Wait for review before merging PR 62/);
    expect(packet).toMatch(/- Work on: Wait for review before merging PR 62/);
    expect(packet).not.toMatch(/- Next action:.*silent synthesis/i);
    expect(packet).not.toMatch(/- Work on:.*silent synthesis/i);
    expect(packet).not.toMatch(/Continue: Dogfood dump/);
    expect(packet).toContain("- Target tool: Cursor");
    expect(packet).not.toContain("- Target tool: GitHub");
    expect(packet).toContain("- Compact mode: off");
    expect(packet).not.toMatch(/No pinned decisions captured yet/);
    const decisionSection = packet.split("### Accepted memory")[1]?.split("###")[0] ?? "";
    expect(decisionSection).not.toMatch(/No accepted decisions captured yet/);
    expect(decisionSection).toMatch(/Pulse stays three panels/);
    expect(decisionSection).toMatch(/Cursor is the door/);
    expect(decisionSection).not.toMatch(/Wait-for-review next when merge is locked/);
    expect(decisionSection).not.toMatch(/Merge lock beats Merge PR/);
    expect(packet).not.toMatch(/Should Do Not Do become/);
    expect(packet).not.toMatch(/Need compiler tests before implementation/);
    const constraintSection = packet.split("### Important constraints")[1]?.split("##")[0] ?? "";
    expect(constraintSection).toMatch(/Do not widen OAuth/);
    expect(constraintSection).toMatch(/Pulse stays three panels/);
    expect(constraintSection).toMatch(/Do not rebuild the canvas/);
    expect(constraintSection).toMatch(/Do not merge until reviewed/);
    expect(constraintSection).toMatch(/Do not invent dumps/);
    expect(constraintSection).toMatch(/github token/i);
    expect(constraintSection).toMatch(/try hypher/i);
    expect(constraintSection.match(/Do not invent dumps/g)?.length).toBe(1);
    const taskSection = packet.split("### Active tasks")[1]?.split("- Suggested next move:")[0] ?? "";
    expect(taskSection).not.toMatch(/Merge PR 62/);
    expect(taskSection).toMatch(/Wait for review before merging PR 62/);
    expect(taskSection.match(/Wait for review before merging PR 62/g)?.length).toBe(1);
    expect(packet).not.toMatch(/usabl\.\.\./);
    expect(packet).not.toMatch(/Merg\.\.\./);
    expect(packet).not.toMatch(/now\.\.\.\./);
    expect(packet).not.toMatch(/Compiled from the latest dump/);
    expect(packet).toMatch(/Suggested next move: Start with Wait for review before merging PR 62/);
  });

  it("keeps Wait-for-review identity when the fetch window is full of compiler changelog", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const latestBody = "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Do not merge until reviewed. GitHub is a signal. Cursor is the door.";
    const changelogTitles = [
      "Suggested next move is wait-for-review, not dump Next",
      "Changelog titles do not replace identity",
      "Changelog titles leave the fetch window",
      "Changelog titles leave Recent changes",
      "Packet current state leads Recent changes",
      "Changelog titles are not session identity",
      "Changelog titles do not fill Accepted memory",
      "Suggested next move is Start with, not dump compile",
      "Packet current state is last-handoff",
      "Dump-only constraints keep packet slots",
      "Merge lock beats Merge PR next move",
      "Changelog titles leave a recency-12 fetch window",
    ];
    const changelogEvents: AgentEvent[] = changelogTitles.map((title, index) => ({
      id: `cl-${index}`,
      userId: "u1",
      projectId: "p1",
      source: "cursor",
      kind: "handoff",
      title,
      body: latestBody,
      status: "reviewed",
      createdAt: 2000 - index,
    }));
    const waitEvent: AgentEvent = {
      id: "wait-lock",
      userId: "u1",
      projectId: "p1",
      source: "cursor",
      kind: "handoff",
      title: "Wait-for-review next when merge is locked",
      body: latestBody,
      suggestedActions: ["Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo"],
      status: "reviewed",
      createdAt: 100,
    };
    const recencyWindow = [...changelogEvents, waitEvent]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 12);
    const recencyMemory = {
      ...memory,
      summary: dump,
      currentGoal: "",
      currentDirection: "",
      importantDecisions: [],
      openQuestions: [],
      blockers: [],
      staleAssumptions: [],
      nextActions: [
        {
          id: "continue",
          title: "Continue: Dogfood dump on the real hypher project.",
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested" as const,
          createdAt: 950,
          updatedAt: 950,
        },
        {
          id: "dump-next",
          title: "confirm silent synthesis thickened this note without a generate button",
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested" as const,
          createdAt: 940,
          updatedAt: 940,
        },
        {
          id: "na1",
          title: "Merge PR 62 and deploy Vercel plus Convex so production get_project_context drops the dump echo",
          rationale: "Compiled from the latest dump or writeback.",
          status: "suggested" as const,
          createdAt: 900,
          updatedAt: 900,
        },
      ],
    };
    const recencyCaptures = [{
      id: "n-dump",
      kind: "note" as const,
      content: dump,
      maturity: "fleeting" as const,
      projectId: "p1",
      createdAt: 40,
      modifiedAt: 60,
    }];
    const recencyPacket = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: recencyMemory,
      captures: recencyCaptures,
      actions: [],
      agentEvents: recencyWindow,
      generatedAt: 2000,
    });
    expect(recencyPacket).not.toMatch(/- Short summary: Wait-for-review next when merge is locked/);
    expect(recencyPacket).toMatch(/- Short summary: Wait for review before merging PR 62/);
    expect(recencyPacket).toMatch(/- Current state: Wait for review before merging PR 62/);
    expect(recencyPacket).not.toMatch(/- Short summary: Session 2 should start warm/);
    expect(recencyPacket).not.toMatch(/- Short summary: Changelog titles/);
    const recencyRecent = recencyPacket.split("## Recent changes")[1]?.split("##")[0] ?? "";
    expect(recencyRecent).toMatch(/Wait for review before merging PR 62/);
    expect(recencyRecent).not.toMatch(/Changelog titles/);
    expect(hydratePacketAgentEvents(recencyWindow, recencyMemory, recencyCaptures)[0]?.title)
      .toBe("Wait for review before merging PR 62");
    const recencyDecisions = recencyPacket.split("### Accepted memory")[1]?.split("###")[0] ?? "";
    expect(recencyDecisions).toMatch(/Pulse stays three panels/);
    expect(recencyDecisions).toMatch(/Cursor is the door/);
    expect(recencyDecisions).toMatch(/GitHub is a signal/);
    expect(recencyPacket).toContain("- Target tool: Cursor");
    expect(recencyPacket).not.toContain("- Target tool: GitHub");

    const recencyWide = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "",
        currentDirection: "",
        importantDecisions: [],
        openQuestions: [],
        blockers: [],
        staleAssumptions: [],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [...changelogEvents, waitEvent]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, PACKET_AGENT_EVENT_FETCH_LIMIT),
      generatedAt: 2000,
    });
    expect(recencyWide).toMatch(/- Short summary: Wait-for-review next when merge is locked/);

    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "",
        currentDirection: "",
        importantDecisions: [],
        openQuestions: [],
        blockers: [],
        staleAssumptions: [],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: prioritizeAgentEventsForPacket([...changelogEvents, waitEvent], PACKET_AGENT_EVENT_FETCH_LIMIT),
      generatedAt: 2000,
    });
    expect(packet).toMatch(/- Short summary: Wait-for-review next when merge is locked/);
    expect(packet).toMatch(/- Current state: Wait-for-review next when merge is locked/);
    const recentSection = packet.split("## Recent changes")[1]?.split("##")[0] ?? "";
    expect(recentSection).toMatch(/Wait-for-review next when merge is locked/);
    expect(recentSection).not.toMatch(/Changelog titles leave Recent changes/);
  });

  it("does not use a stored compiler-changelog summary as session identity", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const latestBody = "Do not widen OAuth. Pulse stays three panels. Do not rebuild the canvas. Do not merge until reviewed.";
    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: "Changelog titles leave the fetch window",
        currentGoal: "",
        currentDirection: "",
        importantDecisions: [],
        openQuestions: [],
        blockers: [],
        staleAssumptions: [],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [{
        id: "cl-1",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "handoff",
        title: "Changelog titles leave the fetch window",
        body: latestBody,
        status: "reviewed",
        createdAt: 2000,
      }],
      generatedAt: 2000,
    });
    expect(packet).not.toMatch(/- Short summary: Changelog titles leave the fetch window/);
    expect(packet).not.toMatch(/- Current state: Changelog titles leave the fetch window/);
    expect(packet).toMatch(/- Short summary: Session 2 should start warm/);
    expect(packet).toMatch(/Trying to become: Session 2 should start warm/);
  });

  it("does not drop dump-only do-nots behind a full writeback constraint list", () => {
    const dump =
      "Dogfood dump on the real hypher project. Product: dump → one note agents read → writeback. Session 2 should start warm. Do not: invent dumps, gate bind on a github token, or treat try hypher as the home. Next: confirm silent synthesis thickened this note without a generate button.";
    const filler = Array.from({ length: 12 }, (_, index) => `Do not ship filler surface ${index}.`);
    const packet = compileBuilderBrief({
      project: { ...project, name: "hypher", description: "" },
      memory: {
        ...memory,
        summary: dump,
        currentGoal: "",
        currentDirection: "",
        importantDecisions: [],
        constraints: [],
      },
      captures: [{
        id: "n-dump",
        kind: "note",
        content: dump,
        maturity: "fleeting",
        projectId: "p1",
        createdAt: 40,
        modifiedAt: 60,
      }],
      actions: [],
      agentEvents: [{
        id: "locks",
        userId: "u1",
        projectId: "p1",
        source: "cursor",
        kind: "handoff",
        title: "Writeback filled the constraint list",
        body: filler.join(" "),
        suggestedActions: ["Keep dump-only constraints on the packet"],
        status: "reviewed",
        createdAt: 900,
      }],
      generatedAt: 900,
    });
    const constraintSection = packet.split("### Important constraints")[1]?.split("##")[0] ?? "";
    expect(constraintSection).toMatch(/Do not invent dumps/);
    expect(constraintSection).toMatch(/github token/i);
    expect(constraintSection).toMatch(/try hypher/i);
    expect(constraintSection.match(/Do not invent dumps/g)?.length).toBe(1);
    const doNotSection = packet.split("### What not to do")[1]?.split("###")[0] ?? "";
    expect(doNotSection).toMatch(/Do not invent dumps/);
    expect(doNotSection).toMatch(/try hypher/i);
  });
});

describe("brief standing and structured revision", () => {
  const proposalBase = {
    schemaVersion: 1 as const,
    constraints: ["Do not transfer code"],
    decisions: [{ decision: "Keep Convex", reason: "The pilot stays on existing storage", status: "reported" as const }],
    completed: ["Schema"],
    unverified: ["CLI switch not run"],
    blockers: [],
    nextAction: "Compare the working tree",
    repo: { repository: "litterthanlit/hypher", branch: "main", commit: "abc123", dirty: false },
  };

  it("labels heuristic memory as inferred and keeps an accepted sourced constraint", () => {
    const packet = compileBuilderBrief({
      project,
      memory: {
        ...memory,
        model: "heuristic:dump",
        acceptedCrystallizedSuggestions: [{
          kind: "constraint",
          text: "Accepted source metadata still renders when the string array is missing.",
          sourceType: "capture",
          sourceId: "n1",
          createdAt: 10,
          status: "active",
          updatedAt: 20,
        }],
      },
      captures,
      actions,
      agentEvents,
      handoffs,
      generatedAt: 123,
    });

    expect(packet).toContain("- Brief compiler: project-context-v3");
    expect(packet).toContain("- Memory model: heuristic:dump");
    expect(packet).toContain("- Memory understanding: heuristic");
    expect(packet).toContain("- Unsourced statement standing: inferred");
    expect(packet).toContain("- Heuristic extraction is not full project understanding.");
    expect(packet).toContain("- [memory:decision/inferred] The Builder Brief is the core product primitive.");
    expect(packet).toContain("- [accepted memory:constraint] Accepted source metadata still renders when the string array is missing.");
    expect(packet).not.toContain("[accepted memory:constraint/inferred]");
    expect(packet).not.toContain("claude-sonnet");
  });

  it("labels hosted and agent-compiled lines without calling them heuristic understanding", () => {
    const hosted = compileBuilderBrief({
      project,
      memory: { ...memory, model: "hosted:claude-sonnet-4-20250514:project-memory-v1:dump" },
      captures: [],
      actions: [],
      agentEvents: [],
      handoffs: [],
      generatedAt: 123,
    });
    expect(hosted).toContain("- [memory:decision/unverified] The Builder Brief is the core product primitive.");
    expect(hosted).toContain("- Hosted model output is unverified. It is not user approval or a captured test result.");
    expect(hosted).not.toContain("Heuristic extraction is not full project understanding.");

    const agent = compileBuilderBrief({
      project,
      memory: { ...memory, model: "agent-synthesis:cursor" },
      captures: [],
      actions: [],
      agentEvents: [],
      handoffs: [],
      generatedAt: 123,
    });
    expect(agent).toContain("- [memory:constraint/agent-reported] The compiler must remain pure and deterministic.");
    expect(agent).toContain("- Agent-compiled lines without an accepted source are agent-reported.");
    expect(agent).toContain("- Memory understanding: compiled");
  });

  it("keeps a legacy hosted fallback labeled inferred", () => {
    const packet = compileBuilderBrief({
      project,
      memory: { ...memory, model: "claude-sonnet-4-20250514+generate-fallback:dump" },
      captures: [],
      actions: [],
      agentEvents: [],
      handoffs: [],
      generatedAt: 123,
    });
    expect(packet).toContain("- Memory understanding: heuristic");
    expect(packet).toContain("- [memory:decision/inferred] The Builder Brief is the core product primitive.");
    expect(packet).toContain("- Heuristic extraction is not full project understanding.");
  });

  it("uses the latest structured revision as the brief and checks active sources", () => {
    const older: Handoff = {
      ...handoffs[0]!,
      id: "old-structured",
      revision: 1,
      generatedAt: 10,
      proposal: {
        ...proposalBase,
        goal: "Ship the old canvas",
        sources: [{ ref: "old session", kind: "agent_report" }],
      },
    };
    const latest: Handoff = {
      ...handoffs[0]!,
      id: "latest-structured",
      revision: 4,
      generatedAt: 80,
      proposal: {
        ...proposalBase,
        goal: "Finish the source-backed brief",
        sources: [
          { ref: "live-note", kind: "capture", sourceId: "n1" },
          { ref: "stale-note", kind: "capture", sourceId: "n-stale" },
          { ref: "older-live-note", kind: "capture", sourceId: "n-older-live" },
          { ref: "agent session", kind: "agent_report" },
        ],
      },
    };
    const compiled = compileProjectContextWithMeta({
      project,
      memory: {
        ...memory,
        importantDecisions: ["Replace the payment route"],
      },
      captures,
      actions,
      agentEvents,
      handoffs: [older, latest],
      generatedAt: 123,
    });
    const packet = compiled.packet;

    expect(packet).toContain("Brief compiler: project-context-v3");
    expect(packet).toContain("Handoff schema: 1");
    expect(packet).toContain("Authoritative record: structured handoff revision 4");
    expect(packet).toContain("Current structured handoff revision: 4");
    expect(packet).toContain("Finish the source-backed brief");
    expect(packet).toContain("Agent-reported: Keep Convex");
    expect(packet).toContain("Unverified: CLI switch not run");
    expect(packet).toContain("- Active sourced record: capture n1");
    expect(packet).toContain("- Unverified source: stale-note is inactive");
    expect(packet).toContain("- Source not included in supplied records: older-live-note");
    expect(packet).toContain("- Agent-reported source: agent session was not checked against an active record");
    expect(packet).not.toContain("Ship the old canvas");
    expect(packet).not.toContain("Replace the payment route");
    expect(compiled.sourceCaptureIds).toEqual(["n1"]);
    expect(compiled.excludedSourceCaptureIds).toEqual(["n-stale"]);
    expect(compiled.requestedTask).toBe("Compare the working tree");
  });

  it("ignores fields on a stored revision that this compiler does not know", () => {
    const withExtras = (extra: Record<string, unknown>) => ({
      ...proposalBase,
      goal: "Finish the source-backed brief",
      sources: [{ ref: "agent session", kind: "agent_report" as const, ...extra }],
      decisions: [{ ...proposalBase.decisions[0]!, ...extra }],
      ...extra,
    });
    const compile = (proposal: Handoff["proposal"]) => compileProjectContextWithMeta({
      project, memory, captures, actions, agentEvents, generatedAt: 123,
      handoffs: [{ ...handoffs[0]!, id: "s1", revision: 2, generatedAt: 50, proposal }],
    });
    const plain = compile(withExtras({}));
    const noisy = compile(withExtras({ ledgerId: "d-1", ledger: { revision: 14 }, durationMs: 960 }) as Handoff["proposal"]);
    expect(noisy.packet).toBe(plain.packet);
    expect(noisy.packet).not.toMatch(/ledger|d-1|durationMs/);
    expect(noisy.requestedTask).toBe(plain.requestedTask);
  });

  const structuredAt = (id: string, revision: number, generatedAt: number, overrides: Partial<Handoff["proposal"] & object> = {}): Handoff => ({
    ...handoffs[0]!,
    id,
    revision,
    generatedAt,
    proposal: {
      ...proposalBase,
      goal: "Finish the explicit handoff",
      sources: [{ ref: "agent session", kind: "agent_report" }],
      ...overrides,
    },
  });

  it("does not mark a structured brief stale for a newer Cursor session-end receipt", () => {
    const structured = structuredAt("s1", 2, 50);
    const cursorReceipt: AgentEvent = {
      id: "cursor-end",
      userId: "u1",
      projectId: "p1",
      source: "cursor",
      kind: "handoff",
      title: "Cursor session ended (litterthanlit/hypher)",
      body: [
        "Cursor session-end receipt. One handoff event. Not a compiled Builder Brief. No product status inferred.",
        "",
        "Repo: litterthanlit/hypher",
        "Branch: main",
        "Ended: completed",
        "",
        "Local git status (files only):",
        "- M hypher-web/src/lib/projectContext.ts",
      ].join("\n"),
      status: "new",
      createdAt: 90,
    };
    const quiet = compileProjectContextWithMeta({
      project, memory, captures: [], actions: [], agentEvents: [cursorReceipt], handoffs: [structured], generatedAt: 123,
    });
    expect(quiet.packet).not.toContain("needs reconciliation");
    expect(quiet.freshness).not.toContain("needs reconciliation");

    const productHandoff: AgentEvent = {
      ...cursorReceipt,
      id: "codex-end",
      source: "codex",
      title: "Moved resume text into the tool result",
      body: "Resume now renders the handoff packet in content. Next: record the live switch.",
    };
    const stale = compileProjectContextWithMeta({
      project, memory, captures: [], actions: [], agentEvents: [cursorReceipt, productHandoff], handoffs: [structured], generatedAt: 123,
    });
    expect(stale.packet).toContain("Newer legacy agent writeback (Moved resume text into the tool result) needs reconciliation");
  });

  it("tells agents what a person added after the revision, and nothing the revision already cites", () => {
    const structured = structuredAt("s1", 2, 50, {
      sources: [{ ref: "capture:cited", kind: "capture", sourceId: "cited", label: "Pinned" }],
    });
    const note = (id: string, content: string, modifiedAt: number, extra: Partial<AnyObject> = {}) => ({
      id, kind: "note", content, maturity: "fleeting", projectId: "p1", createdAt: modifiedAt, modifiedAt, ...extra,
    }) as AnyObject;
    const captures = [
      note("before", "Dumped before the save", 40),
      note("cited", "Cited, then touched by Copy brief", 70, { pinnedAsDecision: true }),
      note("pinned", "Round totals once, at the end", 80, { pinnedAsDecision: true }),
      note("dump", "Coupons stay for v1", 90),
    ];
    const fresh = compileProjectContextWithMeta({
      project, memory, captures: [captures[0], captures[1]], actions: [], agentEvents: [], handoffs: [structured], generatedAt: 123,
    });
    expect(fresh.packet).not.toContain("not in it yet");
    expect(fresh.freshness).not.toContain("newer human context");

    const stale = compileProjectContextWithMeta({
      project, memory, captures, actions: [], agentEvents: [], handoffs: [structured], generatedAt: 123,
    });
    expect(stale.packet).toContain([
      "Newer than revision 2, not in it yet (fold these into the next save):",
      "- Pinned decision: Round totals once, at the end",
      "- Capture: Coupons stay for v1",
    ].join("\n"));
    expect(stale.packet).not.toContain("Cited, then touched");
    expect(stale.packet).not.toContain("Dumped before the save");
    expect(stale.freshness).toContain("newer human context needs folding in");
  });

  it("shows what changed since the previous structured revision, including a dropped constraint", () => {
    const previous = structuredAt("s2", 2, 40, {
      constraints: ["Do not transfer code", "Pulse stays three panels"],
      decisions: [
        { decision: "Keep Convex", reason: "Existing storage", status: "reported" },
        { decision: "Use the queue", reason: "Retries", status: "reported" },
        { decision: "Ship on Friday", reason: "Pilot date", status: "reported" },
      ],
    });
    const latest = structuredAt("s3", 3, 60, {
      constraints: ["do not transfer code", "No new panels"],
      decisions: [
        { decision: "keep convex", reason: "Existing storage", status: "reported" },
        { decision: "Use direct writes", reason: "Simpler", status: "reported", supersedes: "Use the queue" },
        { decision: "Record the Mac switch", reason: "Proof", status: "reported" },
      ],
    });
    const packet = compileProjectContextWithMeta({
      project, memory, captures: [], actions: [], agentEvents: [], handoffs: [previous, latest], generatedAt: 123,
    }).packet;
    const section = packet.split("Changed since revision 2:\n")[1]?.split("\n\n")[0] ?? "";
    expect(section.split("\n")).toEqual([
      "- Removed constraint: Pulse stays three panels",
      "- Added constraint: No new panels",
      "- Superseded decision: Use the queue → Use direct writes",
      "- Removed decision: Ship on Friday",
      "- Added decision: Record the Mac switch",
    ]);

    const unchanged = compileProjectContextWithMeta({
      project, memory, captures: [], actions: [], agentEvents: [], handoffs: [previous, { ...previous, id: "s4", revision: 3 }], generatedAt: 123,
    }).packet;
    expect(unchanged).not.toContain("Changed since revision");
  });

  it("bounds the revision diff", () => {
    const many = Array.from({ length: 8 }, (_, index) => `Old constraint ${index}`);
    const previous = structuredAt("s5", 1, 40, { constraints: many });
    const latest = structuredAt("s6", 2, 60, { constraints: many.map((item) => item.replace("Old", "New")) });
    const packet = compileProjectContextWithMeta({
      project, memory, captures: [], actions: [], agentEvents: [], handoffs: [latest, previous], generatedAt: 123,
    }).packet;
    const section = packet.split("Changed since revision 1:\n")[1]?.split("\n\n")[0] ?? "";
    expect(section.split("\n")).toHaveLength(8);
    expect(section).toContain("- Removed constraint: Old constraint 0");
    expect(section).toContain("- … 9 more changes");
  });
});
