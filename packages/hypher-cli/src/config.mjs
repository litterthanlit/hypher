/**
 * Local settings `init` writes, and the repositories a human linked.
 * Hooks upload nothing for a repository that is not in the link list.
 */
import { paths } from "./env.mjs";
import { readJson, writeJson } from "./fsutil.mjs";

/**
 * @typedef {object} HypherConfig
 * @property {string} [apiBase]
 * @property {string} [machineName]
 * @property {string} [keyId]
 * @property {string} [keyName]
 * @property {string} [credentialStore]
 * @property {string} [nodePath]
 * @property {string} [installedVersion]
 */

/** @returns {HypherConfig | null} */
export function readConfig(env = process.env) {
  return readJson(paths(env).config);
}

export function writeConfig(config, env = process.env) {
  writeJson(paths(env).config, config);
}

/** @returns {Record<string, { projectId: string, projectName?: string, linkedAt: number, source?: "account" }>} */
export function readLinks(env = process.env) {
  const links = readJson(paths(env).links, {});
  return links && typeof links === "object" ? links : {};
}

/** Link keys are lower-case owner/repo. */
export function linkKey(repository) {
  return String(repository ?? "").trim().toLowerCase();
}

export function linkFor(repository, env = process.env) {
  if (!repository) return null;
  return readLinks(env)[linkKey(repository)] ?? null;
}

export function saveLink(repository, link, env = process.env) {
  const links = readLinks(env);
  links[linkKey(repository)] = { ...link, linkedAt: link.linkedAt ?? Date.now() };
  writeJson(paths(env).links, links);
}

export function removeLink(repository, env = process.env) {
  const { [linkKey(repository)]: _gone, ...links } = readLinks(env);
  writeJson(paths(env).links, links);
}
