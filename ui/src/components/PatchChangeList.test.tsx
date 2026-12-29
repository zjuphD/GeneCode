import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PatchChangeList } from "./PatchChangeList";
import { CHANGE_SEQUENCE_SHOWN, describePatchChange } from "./patchChangeLabels";
import type { PreviewOperationRow } from "../agent/patchTypes";

afterEach(cleanup);

const insert: PreviewOperationRow = {
  operationId: "op-insert",
  kind: "insert",
  coordinates: "@4",
  reason: "加入一段接头",
  lengthDelta: 4,
  position: 4,
  afterSequence: "GGTA",
};
const replace: PreviewOperationRow = {
  operationId: "op-replace",
  kind: "replace",
  coordinates: "[10, 13)",
  reason: "改成同义密码子",
  lengthDelta: 0,
  start: 10,
  end: 13,
  beforeSequence: "GCT",
  afterSequence: "GCC",
};
const removeSeq: PreviewOperationRow = {
  operationId: "op-delete",
  kind: "delete",
  coordinates: "[20, 22)",
  reason: "去掉多余碱基",
  lengthDelta: -2,
  start: 20,
  end: 22,
  beforeSequence: "AT",
};
const addFeature: PreviewOperationRow = {
  operationId: "op-feature",
  kind: "add_feature",
  coordinates: "[0, 30)",
  reason: "标出启动子",
  lengthDelta: 0,
  start: 0,
  end: 30,
  featureName: "T7 promoter",
  featureType: "promoter",
};
const removeFeature: PreviewOperationRow = {
  operationId: "op-remove",
  kind: "remove_feature",
  coordinates: "old-feature",
  reason: "旧注释已过期",
  lengthDelta: 0,
};

describe("describePatchChange", () => {
  it("names each kind the way the diff tooltip does and writes positions 1-based", () => {
    expect(describePatchChange(insert)).toMatchObject({ label: "插入", where: "位置 5", delta: "+4 bp" });
    expect(describePatchChange(replace)).toMatchObject({ label: "替换", where: "11–13", delta: "" });
    expect(describePatchChange(removeSeq)).toMatchObject({ label: "删除", where: "21–22", delta: "-2 bp" });
    expect(describePatchChange(addFeature)).toMatchObject({ label: "加注释「T7 promoter」", where: "1–30" });
    expect(describePatchChange(removeFeature)).toMatchObject({ label: "删注释", where: "位置未知" });
  });

  it("labels before and after sequences by kind and keeps the reason", () => {
    const view = describePatchChange(replace);
    expect(view.reason).toBe("改成同义密码子");
    expect(view.before).toMatchObject({ label: "替换前", shown: "GCT", full: "GCT", truncated: false });
    expect(view.after).toMatchObject({ label: "替换后", shown: "GCC" });
    expect(describePatchChange(insert).before).toBeNull();
    expect(describePatchChange(insert).after).toMatchObject({ label: "插入", shown: "GGTA" });
    expect(describePatchChange(removeSeq).before).toMatchObject({ label: "删除", shown: "AT" });
  });

  it("cuts a long sequence and writes its length", () => {
    const long = "ACGT".repeat(40);
    const view = describePatchChange({ ...replace, beforeSequence: long, afterSequence: long });
    expect(view.before).toMatchObject({ shown: `${long.slice(0, CHANGE_SEQUENCE_SHOWN)}…`, full: long, length: 160, truncated: true });
  });
});

describe("PatchChangeList", () => {
  it("renders nothing without operations", () => {
    const { container } = render(<PatchChangeList operations={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("lists every change in a short preview with no fold button", () => {
    render(<PatchChangeList operations={[insert, replace, removeSeq]} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("加入一段接头")).toBeTruthy();
  });

  it("folds more than six changes behind a button that expands and collapses them", () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ ...replace, operationId: `op-${index}`, reason: `原因 ${index}` }));
    render(<PatchChangeList operations={many} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    const more = screen.getByRole("button", { name: "还有 2 处，展开" });
    fireEvent.click(more);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
  });

  it("writes the length next to a shortened sequence", () => {
    const long = "T".repeat(90);
    const { container } = render(<PatchChangeList operations={[{ ...replace, beforeSequence: long, afterSequence: "A" }]} />);
    expect(screen.getByText("（共 90 bp）")).toBeTruthy();
    expect(container.querySelector("code[title]")!.getAttribute("title")).toBe(long);
  });
});
