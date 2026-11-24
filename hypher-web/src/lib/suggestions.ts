import type { AnyObject, Connection, ProjectSuggestion } from "@/types";
import { getDisplayName } from "@/types";

const SIMILARITY_THRESHOLD = 0.45; // MiniLM scores are lower than Apple NLEmbedding

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    magA += a[i]! * a[i]!;
    magB += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Pure computation: given all objects and existing connections,
 * returns NEW connection data to be saved (without IDs — caller assigns them).
 */
export function computeSuggestionsFromData(
  allObjects: AnyObject[],
  existingConnections: Connection[]
): Omit<Connection, "id">[] {
  const embedded = allObjects.filter((o) => o.embedding && o.embedding.length > 0);

  const existingPairs = connectionPairSet(existingConnections);
  const newConnections: Omit<Connection, "id">[] = [];

  for (let i = 0; i < embedded.length; i++) {
    for (let j = i + 1; j < embedded.length; j++) {
      const a = embedded[i]!;
      const b = embedded[j]!;

      const key = pairKey(a.id, b.id);
      if (existingPairs.has(key)) continue;

      const similarity = cosineSimilarity(a.embedding!, b.embedding!);
      if (similarity >= SIMILARITY_THRESHOLD) {
        newConnections.push(buildSuggestionConnection(a, b, similarity));
        existingPairs.add(key);
      }
    }
  }

  return newConnections;
}

export function computeSuggestionsForObject(
  changedObject: AnyObject,
  candidateObjects: AnyObject[],
  existingConnections: Connection[]
): Omit<Connection, "id">[] {
  if (!changedObject.embedding || changedObject.embedding.length === 0) return [];

  const existingPairs = connectionPairSet(existingConnections);
  const newConnections: Omit<Connection, "id">[] = [];

  for (const candidate of candidateObjects) {
    if (candidate.id === changedObject.id) continue;
    if (!candidate.embedding || candidate.embedding.length === 0) continue;

    const key = pairKey(changedObject.id, candidate.id);
    if (existingPairs.has(key)) continue;

    const similarity = cosineSimilarity(changedObject.embedding, candidate.embedding);
    if (similarity >= SIMILARITY_THRESHOLD) {
      newConnections.push(buildSuggestionConnection(changedObject, candidate, similarity));
      existingPairs.add(key);
    }
  }

  return newConnections;
}

function tokenizeWords(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
}

function suggestProjectsLexically(
  obj: AnyObject,
  allObjects: AnyObject[]
): ProjectSuggestion[] {
  const projects = allObjects.filter((o): o is Extract<AnyObject, { kind: "project" }> => o.kind === "project");
  if (projects.length === 0) return [];

  const sourceText =
    obj.kind === "note"
      ? obj.content
      : obj.kind === "artifact"
        ? `${obj.name} ${obj.fileReference ?? ""}`
        : `${obj.name} ${obj.description ?? ""}`;
  const noteTokens = new Set(tokenizeWords(sourceText));
  if (noteTokens.size === 0) return [];

  const scored: ProjectSuggestion[] = [];
  for (const project of projects) {
    const repoParts = tokenizeWords(project.githubRepo);
    const nameParts = tokenizeWords(project.name);
    const descParts = tokenizeWords(project.description);

    let hits = 0;
    for (const token of nameParts) {
      if (noteTokens.has(token)) hits += 3;
    }
    for (const token of repoParts) {
      if (noteTokens.has(token)) hits += 3;
    }
    for (const token of descParts) {
      if (noteTokens.has(token)) hits += 1;
    }

    let bestChildTitle: string | null = null;
    let bestChildHits = 0;
    for (const candidate of allObjects) {
      if (candidate.projectId !== project.id || candidate.id === obj.id || candidate.kind === "project") continue;
      const childTokens = tokenizeWords(getDisplayName(candidate));
      let childHits = 0;
      for (const token of childTokens) {
        if (noteTokens.has(token)) childHits += 1;
      }
      if (childHits > bestChildHits) {
        bestChildHits = childHits;
        bestChildTitle = getDisplayName(candidate);
      }
    }

    const totalScore = hits + bestChildHits;
    if (totalScore < 2) continue;
    const confidence = Math.min(0.95, 0.45 + totalScore * 0.1);
    const reason =
      bestChildHits > hits && bestChildTitle
        ? `Related to "${bestChildTitle}" in ${project.name}`
        : `Matches the project "${project.name}"`;
    scored.push({
      projectId: project.id,
      projectName: project.name,
      confidence,
      reason,
    });
  }

  return scored
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
}

/**
 * Pure computation: suggest projects for an object based on embedding similarity,
 * falling back to fast zero-WASM lexical matching when client embeddings are absent.
 */
export function suggestProjectFromData(
  obj: AnyObject,
  allObjects: AnyObject[]
): ProjectSuggestion[] {
  if (!obj.embedding || obj.embedding.length === 0) {
    return suggestProjectsLexically(obj, allObjects);
  }
  const projects = allObjects.filter(
    (o) => o.kind === "project" && o.embedding && o.embedding.length > 0
  );
  if (projects.length === 0) return suggestProjectsLexically(obj, allObjects);

  return projects
    .map((p) => {
      const metadataSimilarity = cosineSimilarity(obj.embedding!, p.embedding!);
      const childMatches = allObjects
        .filter(
          (candidate) =>
            candidate.projectId === p.id &&
            candidate.id !== obj.id &&
            candidate.embedding &&
            candidate.embedding.length > 0
        )
        .map((candidate) => ({
          candidate,
          similarity: cosineSimilarity(obj.embedding!, candidate.embedding!),
        }))
        .sort((a, b) => b.similarity - a.similarity);

      const bestChild = childMatches[0];
      const confidence = Math.max(metadataSimilarity, bestChild?.similarity ?? 0);
      const projectName = p.kind === "project" ? p.name : "";
      const reason =
        bestChild && bestChild.similarity > metadataSimilarity
          ? `Related to "${getDisplayName(bestChild.candidate)}" in ${projectName}`
          : `Matches the project "${projectName}"`;

      return {
        projectId: p.id,
        projectName,
        confidence,
        reason,
      };
    })
    .filter((s) => s.confidence >= 0.35)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

function connectionPairSet(connections: Connection[]): Set<string> {
  return new Set(connections.map((conn) => pairKey(conn.sourceId, conn.targetId)));
}

function buildSuggestionConnection(
  source: AnyObject,
  target: AnyObject,
  similarity: number
): Omit<Connection, "id"> {
  return {
    sourceId: source.id,
    targetId: target.id,
    sourceKind: source.kind,
    targetKind: target.kind,
    type: "ai_suggested",
    confidence: similarity,
    reason: `Similarity: ${Math.round(similarity * 100)}% — related themes between "${getDisplayName(source)}" and "${getDisplayName(target)}"`,
    createdAt: Date.now(),
  };
}

// ── Drop-to-suggest chip ──────────────────────────────────────────────────────
// Higher threshold than SIMILARITY_THRESHOLD (0.45): "definitely related" vs
// "could be related". Only note-to-note, spatial proximity required on both.
const SPATIAL_RADIUS_PX = 600;
const SEMANTIC_THRESHOLD = 0.7;

/**
 * Given a freshly-dropped note and all canvas objects, return nearby notes
 * that are both within SPATIAL_RADIUS_PX **and** semantically similar
 * (cosine similarity ≥ SEMANTIC_THRESHOLD). Used to drive the SuggestionChip.
 *
 * Requirements for both sides:
 *  - kind === "note"
 *  - embedding present and non-empty
 *  - canvasPosition present
 *  - candidate id !== dropped id
 */
export function suggestRelatedOnDrop(
  dropped: AnyObject,
  allObjects: AnyObject[],
): { candidateIds: string[]; topReason: string } {
  if (!dropped.embedding || !dropped.canvasPosition || dropped.kind !== "note") {
    return { candidateIds: [], topReason: "" };
  }
  const dx = dropped.canvasPosition.x;
  const dy = dropped.canvasPosition.y;
  const r2 = SPATIAL_RADIUS_PX * SPATIAL_RADIUS_PX;

  const matches: { id: string; sim: number; name: string }[] = [];

  for (const o of allObjects) {
    if (o.id === dropped.id) continue;
    if (o.kind !== "note") continue;
    if (!o.embedding || o.embedding.length === 0) continue;
    if (!o.canvasPosition) continue;
    const d2 = (o.canvasPosition.x - dx) ** 2 + (o.canvasPosition.y - dy) ** 2;
    if (d2 > r2) continue;
    const sim = cosineSimilarity(dropped.embedding, o.embedding);
    if (sim >= SEMANTIC_THRESHOLD) {
      matches.push({ id: o.id, sim, name: getDisplayName(o) });
    }
  }

  matches.sort((a, b) => b.sim - a.sim);

  return {
    candidateIds: matches.map((m) => m.id),
    topReason: matches[0]
      ? `Closest match: "${matches[0].name}" (${Math.round(matches[0].sim * 100)}%)`
      : "",
  };
}
