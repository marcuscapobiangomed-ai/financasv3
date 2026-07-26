import { createClient } from "@supabase/supabase-js";

export function sanitizePublicEnv(value: string | undefined, fallback: string) {
  return (value || fallback)
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/[^\x20-\x7E]/g, "");
}

const supabaseUrl = sanitizePublicEnv(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  "https://placeholder-project.supabase.co",
);
const supabaseAnonKey = sanitizePublicEnv(
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  "placeholder-anon-key",
);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    headers: {
      "X-Client-Info": "financas-v3",
    },
  },
});
