/**
 * Files that can make git, an editor, a shell or an agent run a command later. The write tools ask
 * before changing them; the command sandbox refuses to write them.
 */
export const executableFolders = [".husky", ".vscode", ".idea", ".devcontainer", ".claude", ".cursor", ".codex", ".gemini", ".agents", ".zed"];
export const executableFiles = [".mcp.json", ".envrc", ".pre-commit-config.yaml", "lefthook.yml", ".lefthook.yml", "mise.toml", ".mise.toml"];

/** Every later run reads these as instructions, so planted text would outlive the conversation. */
export const instructionFiles = ["agents.md", "claude.md", "gemini.md"];
