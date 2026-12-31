import { describe, expect, it } from "vitest";
import { isInsideRoot, parentDirectory, rootLabel } from "./projectDirectory";

describe("project picker directory navigation", () => {
  it("returns the native Windows parent and stops at the project root", () => {
    const root = "E:\\中文 User\\项目 [QA]";
    const child = root + "\\子目录";
    expect(parentDirectory(child + "\\nested", [root])).toBe(child);
    expect(parentDirectory(child, [root + "\\"])).toBe(root);
    expect(parentDirectory(root, [root])).toBeNull();
    expect(parentDirectory(root + "2\\a", [root])).toBeNull();
    expect(rootLabel(root + "\\")).toBe("项目 [QA]");
    expect(isInsideRoot(child, root)).toBe(true);
  });

  it("keeps drive and share roots intact", () => {
    const share = "\\\\server\\share";
    expect(parentDirectory(share + "\\one", [share])).toBe(share);
    expect(parentDirectory(share, [share])).toBeNull();
    expect(parentDirectory("D:\\one", ["D:\\"])).toBe("D:\\");
    expect(parentDirectory("D:\\", ["D:\\"])).toBeNull();
  });

  it("uses complete POSIX path segments and preserves literal backslashes", () => {
    expect(parentDirectory("/tmp/p/a/", ["/tmp/p"])).toBe("/tmp/p");
    expect(parentDirectory("/tmp/p-old/a", ["/tmp/p"])).toBeNull();
    expect(parentDirectory("/tmp/p\\a/b", ["/tmp"])).toBe("/tmp/p\\a");
    expect(parentDirectory("/tmp/p", ["/tmp/p"])).toBeNull();
  });
});
