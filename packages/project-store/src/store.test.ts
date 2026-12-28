import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@atelier/schema";
import { StaleRevisionError, UserFacingError } from "./errors.ts";
import { LOCK_FILE } from "./lock.ts";
import { readProjectSnapshot, updateProjectFile } from "./store.ts";
import { deadPid, makeProjectFolder } from "./test-helpers.ts";

let root: string;
let folder: string;
let file: string;

beforeEach(async () => {
  ({ root, folder, file } = await makeProjectFolder());
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function rejection(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected rejection");
}

const addSkill = (name: string) => (p: Project): Project => ({ ...p, skills: [...p.skills, { name, agents: [] }] });
const names = (p: Project): string[] => p.skills.map((s) => s.name);
const onlyProjectFile = async (): Promise<string[]> => fs.readdir(folder);

/** Simulates a person saving the file in an editor: valid JSON, different bytes. */
function handEdit(newName: string): string {
  const text = JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), name: newName }, null, 2) + "\n";
  writeFileSync(file, text);
  return text;
}

describe("readProjectSnapshot", () => {
  it("returns the project, the folder and a 16-character revision", async () => {
    const snap = await readProjectSnapshot(folder);
    expect(snap.project.name).toBe("Store Test");
    expect(snap.folder).toBe(folder);
    expect(snap.revision).toMatch(/^[0-9a-f]{16}$/);
    expect((await readProjectSnapshot(folder)).revision).toBe(snap.revision);
  });

  it("changes the revision with any byte of the file, including a BOM and a trailing newline", async () => {
    const original = readFileSync(file);
    const seen = new Set([(await readProjectSnapshot(folder)).revision]);
    const variants = [
      Buffer.concat([original, Buffer.from(" ")]),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original]),
      original.subarray(0, original.length - 1), // no trailing newline
      Buffer.from(original.toString("utf8").replace("Store Test", "Store Tesu")),
    ];
    for (const bytes of variants) {
      writeFileSync(file, bytes);
      seen.add((await readProjectSnapshot(folder)).revision);
    }
    expect(seen.size).toBe(variants.length + 1);
  });

  it("keeps the loader's checks and messages", async () => {
    expect((await rejection(readProjectSnapshot("relative/dir"))).message).toBe("The project folder must be a full path");
    expect((await rejection(readProjectSnapshot(`${folder}/../project`))).message).toBe('The project folder must not contain ".."');
    expect((await rejection(readProjectSnapshot(join(root, "ghost")))).message).toBe("That folder doesn't exist");
    expect((await rejection(readProjectSnapshot(file))).message).toBe("That isn't a folder");
    await fs.rm(file);
    expect((await rejection(readProjectSnapshot(folder))).message).toBe("This folder isn't an Atelier project (no atelier.json)");
    await fs.writeFile(file, Buffer.alloc(11 * 1024 * 1024, 0x20));
    expect((await rejection(readProjectSnapshot(folder))).message).toBe("atelier.json is too large to open (over 10 MB)");
    await fs.rm(file);
    await fs.mkdir(file);
    expect((await rejection(readProjectSnapshot(folder))).message).toBe("atelier.json isn't a regular file");
  });

  it.runIf(process.platform === "win32")("refuses a UNC path without touching the network", async () => {
    for (const bad of ["\\\\server\\share\\p", "//server/share/p", "\\\\?\\C:\\x"]) {
      const err = await rejection(readProjectSnapshot(bad));
      expect(err).toBeInstanceOf(UserFacingError);
      expect(err.message).toBe("The project folder must be on a local drive, not a network or device path");
      expect(await rejection(updateProjectFile(bad, (p) => p))).toBeInstanceOf(UserFacingError);
    }
  });

  it("reads the file even if opening it fails for a moment (a save is renaming over it)", async () => {
    const spy = vi.spyOn(fs, "open").mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "EPERM" }));
    try {
      expect((await readProjectSnapshot(folder)).project.name).toBe("Store Test");
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("reads a file with a BOM", async () => {
    writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(file)]));
    expect((await readProjectSnapshot(folder)).project.name).toBe("Store Test");
  });
});

describe("updateProjectFile", () => {
  it("saves the change, keeps the id, bumps updatedAt and returns the new revision", async () => {
    const before = await readProjectSnapshot(folder);
    const saved = await updateProjectFile(folder, (p) => ({ ...addSkill("one")(p), id: "11111111-1111-4111-8111-111111111111" }));
    expect(saved.project.id).toBe(before.project.id);
    expect(names(saved.project)).toEqual(["one"]);
    expect(saved.project.updatedAt > before.project.updatedAt).toBe(true);
    const after = await readProjectSnapshot(folder);
    expect(after.project).toEqual(saved.project);
    expect(after.revision).toBe(saved.revision);
    expect(after.revision).not.toBe(before.revision);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("accepts the revision it was given", async () => {
    const { revision } = await readProjectSnapshot(folder);
    const saved = await updateProjectFile(folder, addSkill("a"), { expectedRevision: revision });
    // and the new revision works for the next save
    await updateProjectFile(folder, addSkill("b"), { expectedRevision: saved.revision });
    expect(names((await readProjectSnapshot(folder)).project)).toEqual(["a", "b"]);
  });

  it("refuses a stale revision, says what is on disk, and writes nothing", async () => {
    const { revision } = await readProjectSnapshot(folder);
    await updateProjectFile(folder, addSkill("someone else"));
    const bytes = readFileSync(file);
    const err = await rejection(updateProjectFile(folder, addSkill("mine"), { expectedRevision: revision }));
    expect(err).toBeInstanceOf(StaleRevisionError);
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.name).toBe("UserFacingError");
    expect(err.message).toBe("The project changed since you read it. Read it again, then retry.");
    expect((err as StaleRevisionError).currentRevision).toBe((await readProjectSnapshot(folder)).revision);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("without an expected revision, a hand edit between read and rename is not overwritten: it retries on top of it", async () => {
    let runs = 0;
    const saved = await updateProjectFile(folder, (p) => {
      if (++runs === 1) handEdit("Edited by hand"); // the person saves in their editor while we are mid-update
      return addSkill("mine")(p);
    });
    expect(runs).toBe(2);
    expect(saved.project.name).toBe("Edited by hand"); // their edit survived
    expect(names(saved.project)).toEqual(["mine"]); // and ours was applied on top
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("with an expected revision, a hand edit between read and rename is refused", async () => {
    const { revision } = await readProjectSnapshot(folder);
    let edited = "";
    const err = await rejection(
      updateProjectFile(
        folder,
        (p) => {
          edited = handEdit("Edited by hand");
          return addSkill("mine")(p);
        },
        { expectedRevision: revision },
      ),
    );
    expect(err).toBeInstanceOf(StaleRevisionError);
    expect(readFileSync(file, "utf8")).toBe(edited);
    expect((err as StaleRevisionError).currentRevision).toBe((await readProjectSnapshot(folder)).revision);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("gives up with a plain message if the file keeps changing", async () => {
    let n = 0;
    const err = await rejection(updateProjectFile(folder, (p) => (handEdit(`Edit ${++n}`), p)));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err).not.toBeInstanceOf(StaleRevisionError);
    expect(n).toBe(4); // the first try and 3 retries
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  describe("when the lock stops being ours between read and rename", () => {
    const foreignLock = async (): Promise<string> =>
      JSON.stringify({ pid: await deadPid(), token: "someone-else", time: Date.now() });

    it("does not write; with an expected revision that is stale, and the other lock is left alone", async () => {
      const { revision } = await readProjectSnapshot(folder);
      const theirs = await foreignLock();
      const before = readFileSync(file);
      const err = await rejection(
        updateProjectFile(
          folder,
          (p) => {
            writeFileSync(join(folder, LOCK_FILE), theirs);
            return addSkill("mine")(p);
          },
          { expectedRevision: revision },
        ),
      );
      expect(err).toBeInstanceOf(StaleRevisionError);
      expect(readFileSync(file).equals(before)).toBe(true);
      expect(readFileSync(join(folder, LOCK_FILE), "utf8")).toBe(theirs); // release only removes our own lock
    });

    it("without an expected revision, takes the lock again from the top and then saves", async () => {
      let runs = 0;
      const theirs = await foreignLock();
      const saved = await updateProjectFile(folder, (p) => {
        if (++runs === 1) writeFileSync(join(folder, LOCK_FILE), theirs); // its owner is dead, so it can be recovered
        return addSkill("mine")(p);
      });
      expect(runs).toBe(2);
      expect(names(saved.project)).toEqual(["mine"]);
      expect(await onlyProjectFile()).toEqual(["atelier.json"]);
    });

    it("treats a deleted lock as lost too", async () => {
      let runs = 0;
      await updateProjectFile(folder, (p) => {
        if (++runs === 1) rmSync(join(folder, LOCK_FILE));
        return addSkill("mine")(p);
      });
      expect(runs).toBe(2);
    });
  });

  describe("the lock file", () => {
    const lockPath = (): string => join(folder, LOCK_FILE);

    it("takes over a lock whose process is not running", async () => {
      writeFileSync(lockPath(), JSON.stringify({ pid: await deadPid(), token: "crashed", time: Date.now() }));
      await updateProjectFile(folder, addSkill("a"), { lockTimeoutMs: 5000 });
      expect(await onlyProjectFile()).toEqual(["atelier.json"]);
    });

    it("takes over a lock held by a running process for more than 10 minutes (the pid may have been reused)", async () => {
      writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, token: "old", time: Date.now() - 11 * 60_000 }));
      await updateProjectFile(folder, addSkill("a"), { lockTimeoutMs: 5000 });
      expect(await onlyProjectFile()).toEqual(["atelier.json"]);
    });

    it("never takes a slow holder's lock: a live process, a few minutes old, times out", async () => {
      const theirs = JSON.stringify({ pid: process.pid, token: "slow", time: Date.now() - 9 * 60_000 });
      writeFileSync(lockPath(), theirs);
      const before = readFileSync(file);
      const err = await rejection(updateProjectFile(folder, addSkill("a"), { lockTimeoutMs: 300 }));
      expect(err).toBeInstanceOf(UserFacingError);
      expect(err.message).toBe("Another program is saving this project. Try again in a moment.");
      expect(readFileSync(lockPath(), "utf8")).toBe(theirs);
      expect(readFileSync(file).equals(before)).toBe(true);
    });

    it("waits for a live lock to be released, then saves", async () => {
      writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, token: "busy", time: Date.now() }));
      setTimeout(() => void fs.rm(lockPath()), 300);
      const saved = await updateProjectFile(folder, addSkill("a"), { lockTimeoutMs: 10_000 });
      expect(names(saved.project)).toEqual(["a"]);
      expect(await onlyProjectFile()).toEqual(["atelier.json"]);
    });

    it("waits on an empty lock that is new (its writer may be about to fill it) but takes one older than 30 s", async () => {
      writeFileSync(lockPath(), "");
      expect((await rejection(updateProjectFile(folder, addSkill("a"), { lockTimeoutMs: 300 }))).message).toBe(
        "Another program is saving this project. Try again in a moment.",
      );
      const old = new Date(Date.now() - 31_000);
      await fs.utimes(lockPath(), old, old);
      await updateProjectFile(folder, addSkill("a"), { lockTimeoutMs: 5000 });
      expect(await onlyProjectFile()).toEqual(["atelier.json"]);
    });

    it("treats a lock that isn't valid JSON, or has no usable pid, like an empty one", async () => {
      for (const junk of ["{not json", JSON.stringify({ pid: 0, token: "x", time: 1 }), JSON.stringify({ pid: "1", token: "x", time: 1 })]) {
        writeFileSync(lockPath(), junk);
        const old = new Date(Date.now() - 31_000);
        await fs.utimes(lockPath(), old, old);
        await updateProjectFile(folder, addSkill("j"), { lockTimeoutMs: 5000 });
        expect(await onlyProjectFile()).toEqual(["atelier.json"]);
      }
    });

    it("is gone after a save, whether it worked or the folder is missing", async () => {
      await updateProjectFile(folder, (p) => p);
      expect(await onlyProjectFile()).toEqual(["atelier.json"]);
      const err = await rejection(updateProjectFile(join(root, "ghost"), (p) => p));
      expect(err.message).toBe("That folder doesn't exist"); // not a lock error
    });
  });

  it("leaves the file byte-identical and no lock behind when change throws", async () => {
    const before = readFileSync(file);
    const refusal = new UserFacingError("Not allowed");
    expect(await rejection(updateProjectFile(folder, () => { throw refusal; }))).toBe(refusal);
    expect(await rejection(updateProjectFile(folder, () => { throw new Error("boom"); }))).toMatchObject({ message: "boom" });
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("refuses a result that isn't a valid project", async () => {
    const before = readFileSync(file);
    const err = await rejection(updateProjectFile(folder, (p) => ({ ...p, name: "" })));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.message).toBe("Couldn't save the project (the change isn't valid)");
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("refuses a board nested too deeply, even a ridiculous one, and writes nothing", async () => {
    const before = readFileSync(file);
    const nest = (depth: number): unknown => {
      let node: Record<string, unknown> = { id: "leaf", type: "text", text: "x" };
      for (let i = 0; i < depth; i++) node = { id: `n${i}`, type: "frame", children: [node] };
      return node;
    };
    for (const depth of [70, 200_000]) {
      const err = await rejection(
        updateProjectFile(folder, (p) => ({
          ...p,
          boards: [{ id: "b1", name: "Deep", root: nest(depth) } as unknown as Project["boards"][number]],
        })),
      );
      expect(err).toBeInstanceOf(UserFacingError);
      expect(err.message).toMatch(/^Couldn't save the project \(/);
      expect(err.message).not.toMatch(/RangeError|stack/i);
      expect(readFileSync(file).equals(before)).toBe(true);
    }
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("refuses a result over 10 MB", async () => {
    const before = readFileSync(file);
    const err = await rejection(updateProjectFile(folder, addSkill("x".repeat(11 * 1024 * 1024))));
    expect(err.message).toBe("Couldn't save the project (it would be over 10 MB)");
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });

  it("applies updates made at the same time in one process one after another, losing none", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => updateProjectFile(folder, addSkill(`s${i}`))));
    const got = names((await readProjectSnapshot(folder)).project);
    expect(got).toHaveLength(20);
    expect(new Set(got).size).toBe(20);
    expect(await onlyProjectFile()).toEqual(["atelier.json"]);
  });
});
