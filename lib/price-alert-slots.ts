import type { SupabaseClient } from "@supabase/supabase-js";

type Selection = {
  email: string;
  today: string;
  origin: string;
  destination: string;
  dates: string[];
  returns?: (string | null)[];
};

// The scanner keeps following triggered and retryable alerts. Paused alerts
// reserve their slot so that resuming cannot unexpectedly exceed the quota.
export async function alertSlotConflict(db: SupabaseClient, selection: Selection, createdIds: string[] = []) {
  const { email, today, origin, destination, dates } = selection;
  const { data, error } = await db.from("flight_price_alerts")
    .select("id,origin_code,destination_code,departure_date,return_date")
    .eq("email", email)
    .is("cancelled_at", null)
    .gte("departure_date", today)
    .in("status", ["active", "paused", "triggered", "error"])
    .limit(11);
  if (error || !data) return { error: "Fiyat alarmları kontrol edilemedi.", status: 503 };
  const existing = data.filter(row => !createdIds.includes(row.id));
  if (existing.length + dates.length > 10) {
    return { error: "Bu e-posta adresi için en fazla 10 aktif alarm oluşturabilirsiniz.", status: 409 };
  }
  if (existing.some(row => row.origin_code === origin && row.destination_code === destination
    && dates.some((date, i) => date === row.departure_date && (selection.returns?.[i] ?? null) === (row.return_date ?? null)))) {
    return { error: "Bu rota ve tarih için zaten aktif bir alarmınız var.", status: 409 };
  }
  return null;
}
