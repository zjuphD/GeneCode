import { describe, expect, it } from "vitest";
import { displayHistoryLabel } from "./historyLabel";

describe("displayHistoryLabel (F12: history labels shown in Chinese, stored labels untouched)", () => {
  it("maps the English labels the editor used to store", () => {
    expect(displayHistoryLabel("Edited sequence")).toBe("手动编辑序列");
    expect(displayHistoryLabel("Applied Agent proposal")).toBe("已应用的补丁");
    expect(displayHistoryLabel("Reverted Agent change")).toBe("撤销补丁的改动");
  });

  it("maps restore and annotation labels, keeping the user's name inside the quotes", () => {
    expect(displayHistoryLabel("Restored before “Insert Kozak”")).toBe("恢复为「Insert Kozak」之前的版本");
    expect(displayHistoryLabel("Restored after “my “quoted” name”")).toBe("恢复为「my “quoted” name」之后的版本");
    expect(displayHistoryLabel("Added annotation “GFP”")).toBe("添加注释「GFP」");
    expect(displayHistoryLabel("Updated annotation “GFP”")).toBe("修改注释「GFP」");
    expect(displayHistoryLabel("Deleted annotation “GFP”")).toBe("删除注释「GFP」");
  });

  it("leaves Chinese labels, Agent titles and unknown text as they are", () => {
    expect(displayHistoryLabel("已自动注释 3 个常见特征")).toBe("已自动注释 3 个常见特征");
    expect(displayHistoryLabel("Renamed sequence")).toBe("Renamed sequence");
    expect(displayHistoryLabel("Added annotation without quotes")).toBe("Added annotation without quotes");
  });

  it("does not answer for Object prototype keys", () => {
    expect(displayHistoryLabel("toString")).toBe("toString");
    expect(displayHistoryLabel("constructor")).toBe("constructor");
  });
});
