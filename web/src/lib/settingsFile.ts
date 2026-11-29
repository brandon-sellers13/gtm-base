import "server-only";
import template from "./base-template.generated.json";
import { api, GitHubError } from "./github";
import { validRepo } from "./reader";
import { commitKeptByOwner } from "./unapproved";

// A base's .claude/settings.json tells Claude Code where to get GTM Base. The
// plugin's trust check refuses a base without it, so a teammate cannot join
// one from a link. Bases made in this app before 0.6.3 were made without it,
// because the bundled template left it out. Their owner adds it from the Team
// page: the template's own file, as a change the owner makes and keeps at once.

export const SETTINGS_PATH = ".claude/settings.json";

function templateSettings(): string {
  const file = template.files.find((f) => f.path === SETTINGS_PATH);
  if (!file) throw new Error("The bundled template has no settings file.");
  return file.content;
}

// Whether the base's main line has no settings file.
export async function settingsFileMissing(token: string, owner: string, repo: string): Promise<boolean> {
  if (!validRepo(owner, repo)) return false;
  try {
    await api(`/repos/${owner}/${repo}/contents/${SETTINGS_PATH}`, { token });
    return false;
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return true;
    throw error;
  }
}

// Adds the template's settings file, only where there is none. Only the base's
// owner may; commitKeptByOwner works that out again from GitHub.
export async function addSettingsFile(options: {
  token: string;
  owner: string;
  repo: string;
  login: string;
  emails: string[];
}): Promise<"added" | "already"> {
  const { token, owner, repo, login, emails } = options;
  if (!(await settingsFileMissing(token, owner, repo))) return "already";
  await commitKeptByOwner({
    token,
    owner,
    repo,
    files: [{ path: SETTINGS_PATH, content: templateSettings() }],
    message:
      "Add the file teammates need to join\n\nIt tells Claude Code where to get GTM Base. Added in GTM Base from the Team page.",
    login,
    emails,
  });
  return "added";
}
