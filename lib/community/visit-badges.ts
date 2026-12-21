import type { SupabaseClient } from "@supabase/supabase-js";
import { isoCountryByAlpha2 } from "../countries/isoSource";
import { COMMUNITY_UUID } from "./safety";

type Candidate = { authorId: unknown; countryCode: unknown };

/** Call only after block, audience and pagination filters. A badge conveys
 * verification for this author and this country, never a global reputation. */
export async function visibleVisitBadges(db: SupabaseClient, scope: "forum" | "social", items: Candidate[]) {
  const users = new Set<string>(), countries = new Set<string>(), approved = new Set<string>();
  const pairs = new Map<string, string>();
  for (const { authorId, countryCode } of items) {
    if (typeof authorId !== "string" || !COMMUNITY_UUID.test(authorId) || typeof countryCode !== "string" || !/^[A-Z]{2}$/.test(countryCode)) continue;
    const code = isoCountryByAlpha2(countryCode)?.alpha3;
    if (!code) continue;
    users.add(authorId);
    countries.add(code);
    pairs.set(`${authorId}:${code}`, countryCode);
  }
  if (pairs.size) {
    try {
      const query = db.from("verified_visits").select("user_id,country_code")
        .eq(scope === "social" ? "show_social_badge" : "show_badge", true);
      // Only use an IN cross-product when every pair occurs on this page.
      // Mixed feeds contain at most 40 pairs. Both fields are validated above.
      const result = pairs.size === users.size * countries.size
        ? await query.in("user_id", [...users]).in("country_code", [...countries])
        : await query.or([...pairs.keys()].map(pair => {
          const [user, code] = pair.split(":");
          return `and(user_id.eq.${user},country_code.eq.${code})`;
        }).join(","));
      if (!result.error) for (const row of result.data || []) {
        const country = pairs.get(`${row.user_id}:${row.country_code}`);
        if (country) approved.add(`${row.user_id}:${country}`);
      }
    } catch { approved.clear(); } // An unavailable preference is private.
  }
  return (user: unknown, country: unknown) => typeof user === "string" && typeof country === "string" && approved.has(`${user}:${country}`);
}
