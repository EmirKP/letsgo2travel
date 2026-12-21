import type { getSupabaseAdmin } from "../supabaseAdmin";

export async function requireUser(request: Request, supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>) {
  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) return null;
  const { data: { user }, error } = await supabase.auth.getUser(token);
  return error ? null : user;
}
