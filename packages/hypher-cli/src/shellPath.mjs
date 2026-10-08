/**
 * `hypher` by name: one marked block that puts ~/.hypher/bin on PATH.
 *
 * Agents run commands in non-interactive shells, which never read ~/.zshrc,
 * so the note's `hypher ack` and the AGENTS.md block's `hypher seal` failed
 * there (first Mac run, October 8, 2026). The block goes in the file each
 * shell reads for every shell: ~/.zshenv for zsh, ~/.bash_profile (macOS) or
 * ~/.bashrc for bash, and a conf.d file for fish. Other shells get one line
 * to add by hand. It is tracked in the manifest like every other change, so
 * `uninstall` takes out exactly the block and keeps the rest of the file.
 */
import path from "node:path";

export const PATH_BEGIN = "# >>> hypher >>> added by `hypher init`, removed by `hypher uninstall`";
export const PATH_END = "# <<< hypher <<<";

const PATH_PATTERN = /# >>> hypher >>>[^\n]*\n[\s\S]*?# <<< hypher <<<\n?/;

/**
 * The startup file for the user's login shell, from SHELL.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} home
 * @returns {{ shell: "zsh" | "bash" | "fish" | null, file: string | null }}
 */
export function shellStartupFile(env, home, platform = process.platform) {
  const shell = path.basename(String(env.SHELL || ""));
  if (shell === "zsh") return { shell, file: path.join(env.ZDOTDIR || home, ".zshenv") };
  if (shell === "bash") return { shell, file: path.join(home, platform === "darwin" ? ".bash_profile" : ".bashrc") };
  if (shell === "fish") return { shell, file: path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "fish", "conf.d", "hypher.fish") };
  return { shell: null, file: null };
}

/** The directory as the shell should see it: $HOME/… when it is under home. Null when it cannot be quoted safely. */
function shellDir(binDir, home) {
  if (/["$`\\\n]/.test(binDir)) return null;
  return binDir.startsWith(`${home}/`) ? `$HOME/${binDir.slice(home.length + 1)}` : binDir;
}

/**
 * The marked block, or null when the directory cannot be written into a shell file safely.
 * Adds the directory once, so nested shells do not stack it.
 */
export function pathBlock(shell, binDir, home) {
  const dir = shellDir(binDir, home);
  if (!dir) return null;
  const body = shell === "fish"
    ? `contains -- "${dir}" $PATH; or set -gx PATH "${dir}" $PATH`
    : `case ":$PATH:" in *":${dir}:"*) ;; *) export PATH="${dir}:$PATH" ;; esac`;
  return `${PATH_BEGIN}\n${body}\n${PATH_END}\n`;
}

/** The line to add by hand when the shell is not one Hypher knows. */
export function manualPathLine(binDir) {
  return `export PATH="${binDir}:$PATH"`;
}

export function hasPathBlock(text) {
  return PATH_PATTERN.test(String(text ?? ""));
}

/** Add or refresh the block. A new block goes at the end, after one blank line. */
export function addPathBlock(text, block) {
  const current = String(text ?? "");
  if (hasPathBlock(current)) return current.replace(PATH_PATTERN, block);
  if (!current) return block;
  return `${current.replace(/\n*$/, "\n")}\n${block}`;
}

/** Take the block out, and the blank line that was added before it. */
export function removePathBlock(text) {
  const current = String(text ?? "");
  const match = current.match(PATH_PATTERN);
  if (!match) return current;
  let before = current.slice(0, match.index);
  const after = current.slice(match.index + match[0].length);
  if (before.endsWith("\n\n")) before = before.slice(0, -1);
  const joined = before + after;
  return joined.trim() ? joined : "";
}
