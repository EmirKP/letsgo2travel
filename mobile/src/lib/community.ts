import { requestJson } from "./api";
import { communityVisibilityChanged } from './communityVisibility';

export type CommunityQuestion = {
  id: string;
  countryCode: string;
  title: string;
  body: string;
  category: string;
  createdAt: string;
  username: string;
  authorId: string | null;
  answerCount: number;
  photoUrl?: string | null;
  isStarter?: boolean;
  isOfficial?: boolean;
  visitBadge?: string;
  profileKey?: string | null;
  avatarUrl?: string | null;
};

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function communityText(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maxLength) : "";
}

export function communityCount(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(10_000_000, Math.round(number))) : 0;
}

export function normalizeCommunityQuestion(value: unknown): CommunityQuestion | null {
  const item = record(value);
  const id = communityText(item.id, 80);
  const title = communityText(item.title, 160);
  const body = communityText(item.body, 800);
  const countryCode = communityText(item.countryCode ?? item.country_code, 2).toUpperCase();
  if (!id || !title || !body || !/^[A-Z]{2}$/.test(countryCode)) return null;
  return {
    id,
    countryCode,
    title,
    body,
    category: communityText(item.category, 60) || "general",
    createdAt: communityText(item.createdAt ?? item.created_at, 40),
    username: communityText(item.username, 40) || "anonim_gezgin",
    authorId: communityText(item.authorId, 80) || null,
    answerCount: communityCount(item.answerCount ?? item.answer_count),
    isStarter: item.isStarter === true,
    isOfficial: item.isOfficial === true,
    ...(countryCode !== "ZZ" && item.visitBadge === countryCode ? { visitBadge: countryCode } : {}),
    profileKey: communityText(item.profileKey, 120) || null,
    avatarUrl: typeof item.avatarUrl === "string" ? item.avatarUrl : null,
    // Only the authenticated media endpoint may supply a post photo.
    photoUrl: typeof item.photoUrl === "string" && item.photoUrl === `/api/country-community/questions/${id}/photo`
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? item.photoUrl : null,
  };
}

export function communityProfileKey(item: { profileKey?: string | null; authorId: string | null; username: string; isStarter?: boolean }) {
  if (item.profileKey) return item.profileKey;
  if (item.authorId) return `user:${item.authorId}`;
  return item.isStarter ? `starter:${item.username}` : null;
}

export type CommunityFeedOptions = { countries?: string[]; searchCountries?: string[]; search?: string; offset?: number; following?: boolean; signal?: AbortSignal };
export async function listCommunityPage(accessToken = "", options: CommunityFeedOptions = {}) {
  const params = new URLSearchParams();
  if (options.countries?.length) params.set("countries", options.countries.join(","));
  if (options.searchCountries?.length) params.set("searchCountries", options.searchCountries.join(","));
  if (options.search?.trim()) params.set("search", options.search.trim());
  if (options.offset) params.set("offset", String(options.offset));
  if (options.following) params.set("following", "1");
  const response = await requestJson<{ data?: unknown; nextOffset?: number | null }>(`/api/country-community/feed${params.size ? `?${params}` : ""}`, {
    timeoutMs: 15_000,
    signal: options.signal,
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  });
  if (!Array.isArray(response.data)) throw new Error("invalid_community_feed");
  const data = response.data.flatMap(item => {
    const question = normalizeCommunityQuestion(item);
    return question ? [question] : [];
  });
  return { data, nextOffset: typeof response.nextOffset === "number" && response.nextOffset > (options.offset || 0) ? response.nextOffset : null };
}
export async function listCommunityQuestions(limit = 40, accessToken = "") {
  const response = await listCommunityPage(accessToken);
  return response.data.slice(0, Math.max(1, Math.min(40, limit)));
}

export type CommunitySafetyTarget = {
  targetType: "question" | "answer";
  targetId: string;
  authorId: string | null;
  username: string;
};

export type CommunityBlock = { userId: string; authorName: string; createdAt: string };

export async function listCommunityBlocks(accessToken: string) {
  const response = await requestJson<{ data?: CommunityBlock[] }>("/api/country-community/blocks", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return Array.isArray(response.data) ? response.data : [];
}

export async function reportCommunityContent(accessToken: string, target: CommunitySafetyTarget, reason: string, note: string) {
  return requestJson<{ success: boolean }>("/api/country-community/report", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: { targetType: target.targetType, targetId: target.targetId, reason, note },
  });
}

export async function blockCommunityAuthor(accessToken: string, target: CommunitySafetyTarget, ownerId?: string) {
  const result = await requestJson<{ success: boolean; userId: string }>("/api/country-community/blocks", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: { targetType: target.targetType, targetId: target.targetId },
  });
  if (result.success) communityVisibilityChanged({ ownerId, blockedUserId: result.userId });
  return result;
}

export async function unblockCommunityAuthor(accessToken: string, userId: string) {
  const result = await requestJson<{ success: boolean }>("/api/country-community/blocks", {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: { userId },
  });
  if (result.success) communityVisibilityChanged();
  return result;
}
