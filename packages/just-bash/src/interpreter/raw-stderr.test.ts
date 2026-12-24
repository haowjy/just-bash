import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";
import { OverlayFs } from "../fs/overlay-fs/overlay-fs.js";

describe("rawStderr", () => {
  const missing = "cat /workspace/nope /home/ana/nope; echo after";

  it("is off by default", async () => {
    const result = await new Bash().exec(missing);
    expect(result.stderr).toBe(
      "cat: <path>: No such file or directory\ncat: <path>: No such file or directory\n",
    );
    expect(result.stdout).toBe("after\n");
  });

  it.each([
    [
      missing,
      "cat: /workspace/nope: No such file or directory\ncat: /home/ana/nope: No such file or directory\n",
    ],
    [
      "bash -c 'cat /workspace/nope'; echo after",
      "cat: /workspace/nope: No such file or directory\n",
    ],
    [
      "bash -c 'printf \"one\\n  at home\\ntwo\\n\" >&2'; echo after",
      "one\n  at home\ntwo\n",
    ],
  ])("keeps stderr as written: %s", async (command, stderr) => {
    const result = await new Bash({ rawStderr: true }).exec(command);
    expect(result.stderr).toBe(stderr);
    expect(result.stdout).toBe("after\n");
  });

  describe("over a real directory", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "raw-stderr-"));
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it("still hides the host root", async () => {
      const bash = new Bash({
        fs: new OverlayFs({ root }),
        rawStderr: true,
      });
      const real = fs.realpathSync.native(root);
      const result = await bash.exec(`cat ${real}/nope`);
      expect(result.stderr).toBe("cat: <path>: No such file or directory\n");
    });
  });
});
