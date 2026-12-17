# 0002: Checkpoints are private copies

**Decision.** Before a file changes, its old content is stored in Tandem's database. Git is not used, also inside a repository.

**Why.** The PRD suggests git-based snapshots in a repository. That writes objects or refs into the user's `.git`, which ADR-4 says must be visible and approved. A private copy gives the same one-step undo for git and plain folders, with one code path.

**Consequences.** Files over 1 MB and binary files are not changed by agents. Old content stays in the database until the conversation is deleted; it may hold secrets, and only the owner can read the data directory.
