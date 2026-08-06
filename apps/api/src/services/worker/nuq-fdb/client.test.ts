import { describe, expect, it, vi } from "vitest";
import { nuqFdbHealthCheck } from "./client";

describe("nuqFdbHealthCheck", () => {
  it("uses a native transaction timeout and shares concurrent checks", async () => {
    let release!: () => void;
    const operation = new Promise<void>(resolve => {
      release = resolve;
    });
    const getReadVersion = vi.fn().mockResolvedValue(1n);
    const doTn = vi.fn(
      async (
        body: (transaction: {
          getReadVersion: typeof getReadVersion;
        }) => Promise<void> | void,
        _options: { timeout: number },
      ) => {
        await body({ getReadVersion });
        await operation;
      },
    );
    const getDatabase = () => ({ doTn }) as never;

    const first = nuqFdbHealthCheck(50, getDatabase);
    const second = nuqFdbHealthCheck(50, getDatabase);

    expect(doTn).toHaveBeenCalledOnce();
    expect(doTn.mock.calls[0][1]).toEqual({ timeout: 50 });
    expect(getReadVersion).toHaveBeenCalledOnce();

    release();
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
  });
});
