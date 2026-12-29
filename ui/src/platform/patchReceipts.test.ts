import { describe, expect, it, vi } from "vitest";
import {
  PATCH_EXPIRED_DETAIL,
  PATCH_SUPERSEDED_DETAIL,
  createPatchReceiptLedger,
  type PatchReceiptOutcome,
} from "./patchReceipts";

function ledgerWithSpy() {
  const deliver = vi.fn<(outcome: PatchReceiptOutcome) => void>();
  return { deliver, ledger: createPatchReceiptLedger(deliver) };
}

describe("patch receipt ledger", () => {
  it("sends previewed at once and nothing more until the proposal is decided", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.incoming("a");
    ledger.send({ requestId: "a", status: "previewed", detail: "预览已生成，等待用户确认" });
    expect(deliver.mock.calls.map(([outcome]) => outcome.status)).toEqual(["previewed"]);
    expect(ledger.isSettled("a")).toBe(false);
  });

  it("gives an applied or cancelled proposal exactly one terminal receipt", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.send({ requestId: "a", status: "previewed" });
    ledger.claim();
    ledger.send({ requestId: "a", status: "applied", detail: "3 bp" });
    ledger.send({ requestId: "a", status: "rejected", detail: "用户取消" });
    expect(deliver.mock.calls.map(([outcome]) => outcome.status)).toEqual(["previewed", "applied"]);
  });

  it("expires an open proposal once, with the given detail", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.send({ requestId: "a", status: "previewed" });
    expect(ledger.expire(PATCH_EXPIRED_DETAIL)).toBe(1);
    expect(ledger.expire(PATCH_EXPIRED_DETAIL)).toBe(0);
    expect(deliver).toHaveBeenLastCalledWith({ requestId: "a", status: "rejected", detail: PATCH_EXPIRED_DETAIL, errors: [] });
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it("does not expire a proposal the user is deciding on", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.send({ requestId: "a", status: "previewed" });
    ledger.claim();
    expect(ledger.expire(PATCH_EXPIRED_DETAIL)).toBe(0);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("rejects an open proposal as superseded when a newer one arrives", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.incoming("a");
    ledger.send({ requestId: "a", status: "previewed" });
    ledger.incoming("b");
    ledger.send({ requestId: "b", status: "previewed" });
    expect(deliver.mock.calls.map(([outcome]) => [outcome.requestId, outcome.status])).toEqual([
      ["a", "previewed"],
      ["a", "rejected"],
      ["b", "previewed"],
    ]);
    expect(deliver.mock.calls[1]![0].detail).toBe(PATCH_SUPERSEDED_DETAIL);
    expect(ledger.expire(PATCH_EXPIRED_DETAIL)).toBe(1);
    expect(deliver).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: "b", detail: PATCH_EXPIRED_DETAIL }));
  });

  it("sends a single rejection for a proposal refused on arrival, even when the user then cancels it", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.send({ requestId: "bad", status: "rejected", detail: "补丁未通过校验", errors: ["x"] });
    expect(ledger.expire(PATCH_EXPIRED_DETAIL)).toBe(0);
    ledger.claim();
    ledger.send({ requestId: "bad", status: "rejected", detail: "用户取消" });
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]![0].detail).toBe("补丁未通过校验");
  });

  it("reopens a settled id when the same proposal is previewed again", () => {
    const { deliver, ledger } = ledgerWithSpy();
    ledger.send({ requestId: "a", status: "rejected", detail: "x" });
    ledger.send({ requestId: "a", status: "previewed" });
    expect(ledger.expire(PATCH_EXPIRED_DETAIL)).toBe(1);
    expect(deliver).toHaveBeenCalledTimes(3);
  });
});
