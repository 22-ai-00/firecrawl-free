import { describe, expect, it, vi } from "vitest";
import { nuqFdbHealthCheck } from "./client";

describe("nuqFdbHealthCheck", () => {
  it("single-flights interleaved checks by native transaction timeout", async () => {
    let release50!: () => void;
    let release20!: () => void;
    const operation50 = new Promise<void>(resolve => {
      release50 = resolve;
    });
    const operation20 = new Promise<void>(resolve => {
      release20 = resolve;
    });
    const getReadVersion = vi.fn().mockResolvedValue(1n);
    const doTn = vi.fn(
      async (
        body: (transaction: {
          getReadVersion: typeof getReadVersion;
        }) => Promise<void> | void,
        options: { timeout: number },
      ) => {
        await body({ getReadVersion });
        await (options.timeout === 50 ? operation50 : operation20);
        if (options.timeout === 20) {
          throw new Error("independent timeout failure");
        }
      },
    );
    const getDatabase = () => ({ doTn }) as never;

    const first = nuqFdbHealthCheck(50, getDatabase);
    const second = nuqFdbHealthCheck(20, getDatabase);
    const third = nuqFdbHealthCheck(50, getDatabase);

    expect(doTn).toHaveBeenCalledTimes(2);
    expect(doTn.mock.calls.map(call => call[1])).toEqual([
      { timeout: 50 },
      { timeout: 20 },
    ]);
    expect(getReadVersion).toHaveBeenCalledTimes(2);

    release50();
    release20();
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    await expect(third).resolves.toBe(true);
  });
});
