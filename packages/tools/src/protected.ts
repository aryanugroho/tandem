/**
 * Files that can make git, an editor, a shell or an agent run a command later. The write tools ask
 * before changing them; the command sandbox refuses to write them.
 */
export const executableFolders = [".husky", ".vscode", ".idea", ".devcontainer", ".claude", ".cursor", ".codex", ".gemini", ".agents"];
export const executableFiles = [".mcp.json", ".envrc"];

/** Every later run reads these as instructions, so planted text would outlive the conversation. */
export const instructionFiles = ["agents.md", "claude.md", "gemini.md"];
