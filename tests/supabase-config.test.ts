import { describe, expect, it } from "vitest";
import { sanitizePublicEnv } from "../lib/supabase";

describe("Supabase public environment sanitization", () => {
  it("removes quotes, control characters and non-Latin header characters", () => {
    expect(sanitizePublicEnv('  "abc.def-123"  ', "fallback")).toBe("abc.def-123");
    expect(sanitizePublicEnv("abc\u0000\u200Bdef", "fallback")).toBe("abcdef");
  });

  it("uses the fallback when a variable is absent", () => {
    expect(sanitizePublicEnv(undefined, "safe-fallback")).toBe("safe-fallback");
  });
});
