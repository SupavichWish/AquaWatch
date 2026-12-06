import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// One Supabase connection per browser tab, for Realtime (alert changes, the Live OCR feed). Uses
// the publishable key, which is safe in the browser.
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let client: SupabaseClient | null = null;

/** The tab's Supabase client, or null when the site has no Supabase settings. */
export function browserSupabase(): SupabaseClient | null {
  if (!URL || !KEY) return null;
  client ??= createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}
