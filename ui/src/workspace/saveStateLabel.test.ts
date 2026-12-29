import { describe, expect, it } from "vitest";
import { saveStateChipLabel } from "./saveStateLabel";

describe("saveStateChipLabel (F8: the top-bar chip says what the file has)", () => {
  it("says the file has everything when it matches the file", () => {
    expect(saveStateChipLabel({ hasError: false, filePath: "/Users/me/pUC19.gb", isDirty: false })).toBe("已写入文件");
  });

  it("says there are edits the file does not have", () => {
    expect(saveStateChipLabel({ hasError: false, filePath: "/Users/me/pUC19.gb", isDirty: true })).toBe("有改动未写入文件");
  });

  it("says the sequence was never saved as a file, whatever the dirty flag", () => {
    expect(saveStateChipLabel({ hasError: false, filePath: null, isDirty: false })).toBe("还没保存成文件");
    expect(saveStateChipLabel({ hasError: false, filePath: null, isDirty: true })).toBe("还没保存成文件");
  });

  it("reports a failed autosave ahead of the file state", () => {
    expect(saveStateChipLabel({ hasError: true, filePath: "/x.gb", isDirty: true })).toBe("自动保存失败");
    expect(saveStateChipLabel({ hasError: true, filePath: null, isDirty: false })).toBe("自动保存失败");
  });

  it("never claims the sequence is saved automatically", () => {
    const labels = [
      saveStateChipLabel({ hasError: false, filePath: null, isDirty: false }),
      saveStateChipLabel({ hasError: false, filePath: "/x.gb", isDirty: true }),
      saveStateChipLabel({ hasError: false, filePath: "/x.gb", isDirty: false }),
      saveStateChipLabel({ hasError: true, filePath: null, isDirty: false }),
    ];
    for (const label of labels) expect(label).not.toMatch(/暂存|已保存|已自动/);
  });
});
