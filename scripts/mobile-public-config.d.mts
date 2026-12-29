export function resolveMobilePublicConfig(
  env: Record<string, string | undefined>,
  options?: { production?: boolean },
): {
  apiBaseUrl: string;
  travelAssistantApiBaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supportEmail: string;
  travelOffers?: { airaloAffiliateUrl?: string; getYourGuideAffiliateUrl?: string };
  appleAuthEnabled: boolean;
  appleMapsToken: string;
};
