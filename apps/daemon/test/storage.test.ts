import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureStorage } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { adoptSettings, chooseStorage, chosenStorage, storageUse } from "../src/storage.ts";

describe("storage use", () => {
  it("measures the folders that are there, once at a time, and says where Tandem's own files are", async () => {
    const root = ensureStorage(mkdtempSync(path.join(tmpdir(), "tandem-use-")));
    expect((await storageUse(root, "/own")).folders).toEqual([]);
    expect(await storageUse(undefined, "/own")).toEqual({ root: null, own: "/own", folders: [], used: 0, free: 0 });
    // A folder that has gone since it was chosen is shown as none chosen, not as an error.
    expect(await storageUse(path.join(root, "gone"), "/own")).toMatchObject({ root: null });
    for (const name of ["notes", "Cowork", "threads", ".worktrees", "projects", "memory", ".git"]) mkdirSync(path.join(root, name));
    writeFileSync(path.join(root, "projects", "a"), "x".repeat(10_000));
    writeFileSync(path.join(root, "loose.txt"), "not a folder");
    symlinkSync(root, path.join(root, "alias"));
    mkdirSync(path.join(root, "threads", "closed"));
    chmodSync(path.join(root, "threads", "closed"), 0o000);
    const first = storageUse(root, "/own");
    expect(storageUse(root, "/own")).toBe(first);
    const use = await first;
    // Real folders as they are, hidden ones left out, and nothing is added to the folder.
    expect(use.folders.map((folder) => folder.name)).toEqual(["Cowork", "memory", "notes", "projects", "threads"]);
    expect(use.used).toBeGreaterThanOrEqual(10_000);
    const again = storageUse(root, "/own");
    expect(again).not.toBe(first);
    await again;
    chmodSync(path.join(root, "threads", "closed"), 0o700);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("choosing where storage goes", () => {
  it("takes a folder as it is, and never one that overlaps what is denied", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-choose-")));
    const make = (...parts: string[]) => {
      const folder = path.join(root, ...parts);
      mkdirSync(folder, { recursive: true });
      return folder;
    };
    const data = make("data");
    const denied = [data, path.join(root, "agents")];
    expect(chosenStorage(data)).toBeUndefined();

    const empty = make("empty");
    expect(chooseStorage(data, empty, denied)).toBe(empty);
    expect(chosenStorage(data)).toBe(empty);

    // A folder the user already keeps things in is used as it is: no folder is added to it.
    const used = make("used");
    writeFileSync(path.join(used, "notes.txt"), "mine");
    make("used", "Cowork");
    expect(chooseStorage(data, used, denied)).toBe(used);
    // The only thing added is the hidden folder for the settings.
    expect(readdirSync(used).sort()).toEqual([".tandem", "Cowork", "notes.txt"]);

    const ours = ensureStorage(make("ours"));
    expect(chooseStorage(data, ours, denied)).toBe(ours);
    const locked = make("locked");
    chmodSync(locked, 0o500);
    const unreadable = make("unreadable");
    chmodSync(unreadable, 0o000);

    for (const refused of ["relative", path.join(root, "missing"), path.join(used, "notes.txt"), "/", data, make("data", "inner"), make(".ssh"), make(".tandem"), make("kept", ".tandem", "inner"), "/usr", "/Library", locked, unreadable]) {
      expect(chooseStorage(data, refused, denied)).toBeUndefined();
    }
    expect(chosenStorage(data)).toBe(ours);
    chmodSync(locked, 0o700);
    chmodSync(unreadable, 0o700);

    // A picked folder that has gone is not used, and a blank file means none.
    writeFileSync(path.join(data, "storage-folder"), path.join(root, "gone"));
    expect(chosenStorage(data)).toBeUndefined();
    writeFileSync(path.join(data, "storage-folder"), "\n");
    expect(chosenStorage(data)).toBeUndefined();
    rmSync(root, { recursive: true, force: true });
  });
});

describe("settings of the user", () => {
  it("are kept in a hidden folder inside theirs, with the earlier ones copied in once, and never in a link", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-settings-")));
    const data = path.join(root, "data");
    const mine = path.join(root, "mine");
    mkdirSync(data);
    mkdirSync(mine);
    writeFileSync(path.join(data, "agents.json"), "old");
    expect(adoptSettings(data, path.join(root, "nothing-yet", ".tandem"))).toBe(path.join(root, "nothing-yet", ".tandem"));
    writeFileSync(path.join(data, "mcp.json"), "old mcp");
    // What is there already is not replaced; what is missing is copied.
    mkdirSync(path.join(mine, ".tandem"));
    writeFileSync(path.join(mine, ".tandem", "mcp.json"), "kept mcp");
    expect(adoptSettings(data, path.join(mine, ".tandem"))).toBe(path.join(mine, ".tandem"));
    expect(readFileSync(path.join(mine, ".tandem", "agents.json"), "utf8")).toBe("old");
    expect(readFileSync(path.join(mine, ".tandem", "mcp.json"), "utf8")).toBe("kept mcp");
    expect(existsSync(path.join(mine, ".tandem", "permissions.json"))).toBe(false);
    // A link or a file where the folder should be is not followed.
    const away = path.join(root, "away");
    mkdirSync(away);
    const other = path.join(root, "other");
    mkdirSync(other);
    symlinkSync(away, path.join(other, ".tandem"));
    expect(adoptSettings(data, path.join(other, ".tandem"))).toBe(data);
    expect(readdirSync(away)).toEqual([]);
    // Kept out of git, and a link inside it is not trusted either.
    expect(readFileSync(path.join(mine, ".tandem", ".gitignore"), "utf8")).toBe("*\n");
    const planted = path.join(root, "planted");
    mkdirSync(path.join(planted, ".tandem"), { recursive: true });
    symlinkSync(path.join(away, "x"), path.join(planted, ".tandem", "mcp.json"));
    expect(adoptSettings(data, path.join(planted, ".tandem"))).toBe(data);
    // A folder that cannot be written is not a reason to fail to start.
    const locked = path.join(root, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    expect(adoptSettings(data, path.join(locked, ".tandem"))).toBe(data);
    chmodSync(locked, 0o700);
    rmSync(root, { recursive: true, force: true });
  });

  it("go along when another folder is chosen, and stay as they are when the same one is chosen again", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-move-")));
    const data = path.join(root, "data");
    const first = path.join(root, "first");
    const second = path.join(root, "second");
    for (const folder of [data, first, second]) mkdirSync(folder);
    const denied = [data, path.join(root, "agents")];
    expect(chooseStorage(data, first, denied)).toBe(first);
    writeFileSync(path.join(first, ".tandem", "agents.json"), "changed");
    expect(chooseStorage(data, first, denied)).toBe(first);
    expect(readFileSync(path.join(first, ".tandem", "agents.json"), "utf8")).toBe("changed");
    expect(chooseStorage(data, second, denied)).toBe(second);
    expect(readFileSync(path.join(second, ".tandem", "agents.json"), "utf8")).toBe("changed");
    rmSync(root, { recursive: true, force: true });
  });
});
