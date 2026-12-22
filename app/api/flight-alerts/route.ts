import { NextResponse } from "next/server";
import { isValidTimeZone, isoDateAfterDays, sanitizeTimeZone, todayIsoInTimeZone } from "@/lib/date-utils";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { priceAlertPreferenceReader } from "@/lib/price-alert-preferences";
import { alertSlotConflict } from "@/lib/price-alert-slots";
import { alertBatchCopy, sendMailAndLog, generateAlertCreatedEmailHtml } from "@/lib/mail";
import {
  createAlertToken,
  hashAlertToken,
  makeUnsubscribeLink,
  priceAlertSubject,
  tokenExpiresInOneYear,
} from "@/lib/price-alerts";

export const dynamic = "force-dynamic";

const alertAttempts = new Map<string, { count: number; resetAt: number }>();
const CABIN_CLASSES = new Set(["economy", "premium_economy", "business", "first"]);

function cleanEmail(email: string) {
  return email.trim().toLowerCase();
}

async function getUserFromRequest(request: Request, supabase: any) {
  const authHeader = request.headers.get("Authorization");
  if (authHeader === null) return { provided: false, user: null };
  if (!authHeader.startsWith("Bearer ")) return { provided: true, user: null };
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) return { provided: true, user: null };
  const { data: { user }, error } = await supabase.auth.getUser(token);
  return { provided: true, user: error ? null : user };
}

function validTravelDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function cleanLabel(value: unknown, fallback: string) {
  return String(value || fallback).replace(/\s+/g, " ").trim().slice(0, 120);
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > 20_000) {
    return NextResponse.json({ error: "İstek çok büyük." }, { status: 413 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json({ error: "Fiyat alarmı servisi şu anda kullanılamıyor." }, { status: 503 });
  }

  const requestUser = await getUserFromRequest(request, supabase);
  if (requestUser.provided && !requestUser.user) {
    return NextResponse.json({ error: "Geçersiz veya süresi dolmuş oturum." }, { status: 401 });
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const attempt = alertAttempts.get(ip);
  if (attempt && attempt.resetAt > now && attempt.count >= 3) {
    return NextResponse.json(
      { error: "Çok fazla fiyat alarmı denemesi yaptınız. Lütfen daha sonra tekrar deneyin." },
      { status: 429, headers: { "Retry-After": "3600" } },
    );
  }
  alertAttempts.set(ip, attempt && attempt.resetAt > now
    ? { ...attempt, count: attempt.count + 1 }
    : { count: 1, resetAt: now + 60 * 60 * 1000 });

  try {
    const body = await request.json();
    const {
      originCode,
      originLabel,
      destinationCode,
      destinationLabel,
      departureDate,
      returnDate,
      tripType,
      adults,
      children,
      infants,
      cabinClass,
      email,
      targetPrice,
      thresholdPercent,
      notifyEmail,
      notifyPush,
    } = body;

    const normalizedEmail = requestUser.user
      ? cleanEmail(String(requestUser.user.email || ""))
      : cleanEmail(String(email));
    const normalizedOrigin = String(originCode || "").trim().toUpperCase();
    const normalizedDestination = String(destinationCode || "").trim().toUpperCase();
    // One explicit, authenticated selection counts as one attempt. Legacy
    // clients and guests still submit a single date. Gaps can occur when
    // some days in the selected week are already active or paused.
    const returnBatch = body.returnDates !== undefined;
    const batch = returnBatch || body.departureDates !== undefined;
    if (batch && !requestUser.user) {
      return NextResponse.json({ error: "Birden fazla tarih için giriş yapman gerekiyor." }, { status: 401 });
    }
    // Vary only one direction per request. Round-trip batches omit returnDate
    // so older servers must reject instead of saving an arbitrary first date.
    const dates: string[] = returnBatch ? body.returnDates : batch ? body.departureDates : [String(departureDate || "").trim()];
    if (!Array.isArray(dates) || dates.length > 7 || dates.length < (batch ? 2 : 1)
      || (returnBatch && (body.departureDates !== undefined || returnDate !== undefined || tripType !== "round_trip"
        || typeof departureDate !== "string" || !validTravelDate(departureDate) || departureDate > dates[0]))
      || (batch && !returnBatch && (departureDate !== undefined || tripType !== "one_way" || returnDate != null))
      || dates.some((date, i) => typeof date !== "string" || !validTravelDate(date) || (i > 0 && date <= dates[i - 1]))
      || Date.parse(dates[dates.length - 1]) - Date.parse(dates[0]) > 6 * 86400000) {
      return NextResponse.json({ error: "Geçerli seyahat tarihleri seç." }, { status: 400 });
    }
    const normalizedTripType = tripType === "round_trip" ? "round_trip" : "one_way";
    const normalizedReturnDate = returnBatch ? dates[0] : normalizedTripType === "round_trip" && returnDate ? String(returnDate).trim() : "";
    const departures = returnBatch ? dates.map(() => departureDate as string) : dates;
    const returns = dates.map(date => returnBatch ? date : normalizedReturnDate || null);
    const normalizedAdults = Number(adults ?? 1);
    const normalizedChildren = Number(children ?? 0);
    const normalizedInfants = Number(infants ?? 0);
    const normalizedCabinClass = String(cabinClass || "economy");
    const normalizedTargetPrice = targetPrice === null || targetPrice === undefined || targetPrice === "" ? null : Number(targetPrice);
    const normalizedThreshold = thresholdPercent === null || thresholdPercent === undefined || thresholdPercent === "" ? 5 : Number(thresholdPercent);
    const normalizedOriginLabel = cleanLabel(originLabel, normalizedOrigin);
    const normalizedDestinationLabel = cleanLabel(destinationLabel, normalizedDestination);
    // Kanal tercihi: varsayilan e-posta. Telefon bildirimi yalniz giris yapmis
    // kullanicilar icin secilebilir (cihaz tokenlari hesaba baglidir) ve
    // varsayilan olarak KAPALIDIR.
    const wantsEmail = notifyEmail === undefined ? true : Boolean(notifyEmail);
    const wantsPush = Boolean(notifyPush) && Boolean(requestUser.user);
    if (!wantsEmail && !wantsPush) {
      return NextResponse.json({ error: "En az bir bildirim kanalı seçmelisin (e-posta veya telefon bildirimi)." }, { status: 400 });
    }
    if (Boolean(notifyPush) && !requestUser.user) {
      return NextResponse.json({ error: "Telefon bildirimi için giriş yapman gerekiyor. E-posta kanalıyla devam edebilirsin." }, { status: 401 });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254) {
      return NextResponse.json({ error: "Geçerli bir e-posta adresi yazın." }, { status: 400 });
    }
    if (!/^[A-Z]{3}$/.test(normalizedOrigin) || !/^[A-Z]{3}$/.test(normalizedDestination) || normalizedOrigin === normalizedDestination) {
      return NextResponse.json({ error: "Kalkış ve varış havalimanı kodları geçersiz." }, { status: 400 });
    }
    if ((normalizedReturnDate && !validTravelDate(normalizedReturnDate))
      || (normalizedTripType === "round_trip" && (!normalizedReturnDate || normalizedReturnDate < departures[0]))) {
      return NextResponse.json({ error: "Seyahat tarihleri geçersiz." }, { status: 400 });
    }
    // Saat dilimi guvenli karsilastirma: "bugun" KULLANICININ istemciden
    // gonderdigi IANA saat dilimine gore hesaplanir. GECERSIZ bir deger
    // gonderilirse istek reddedilir; alan hic yoksa (eski istemciler)
    // tarafsiz UTC kullanilir — sabit Europe/Istanbul varsayimi YOKTUR.
    if (body.timeZone !== undefined && (typeof body.timeZone !== "string" || !isValidTimeZone(body.timeZone.trim()))) {
      return NextResponse.json({ error: "Geçersiz saat dilimi (IANA biçiminde olmalı, örn. Europe/Istanbul)." }, { status: 400 });
    }
    const clientTimeZone = sanitizeTimeZone(body.timeZone);
    const today = todayIsoInTimeZone(clientTimeZone);
    const maxDeparture = isoDateAfterDays(730, clientTimeZone);
    if (departures[0] < today || dates[dates.length - 1] > maxDeparture || normalizedReturnDate > maxDeparture) {
      return NextResponse.json({ error: "Kalkış tarihi bugünden itibaren iki yıl içinde olmalıdır." }, { status: 400 });
    }
    if (!Number.isInteger(normalizedAdults) || normalizedAdults < 1 || normalizedAdults > 9
      || !Number.isInteger(normalizedChildren) || normalizedChildren < 0 || normalizedChildren > 9
      || !Number.isInteger(normalizedInfants) || normalizedInfants < 0 || normalizedInfants > normalizedAdults) {
      return NextResponse.json({ error: "Yolcu sayıları geçersiz." }, { status: 400 });
    }
    if (!CABIN_CLASSES.has(normalizedCabinClass)
      || (normalizedTargetPrice !== null && (!Number.isFinite(normalizedTargetPrice) || normalizedTargetPrice < 1 || normalizedTargetPrice > 10_000_000))
      || !Number.isFinite(normalizedThreshold) || normalizedThreshold < 1 || normalizedThreshold > 90) {
      return NextResponse.json({ error: "Kabin veya fiyat eşiği geçersiz." }, { status: 400 });
    }

    const selection = { email: normalizedEmail, today, origin: normalizedOrigin, destination: normalizedDestination, dates: departures, returns };
    const conflict = await alertSlotConflict(supabase, selection);
    if (conflict) return NextResponse.json({ error: conflict.error }, { status: conflict.status });

    const userId = requestUser.user?.id || null;
    const preferences = await priceAlertPreferenceReader(supabase)(userId);
    const effectiveEmail = wantsEmail && preferences.email;
    const effectivePush = wantsPush && preferences.push;
    const tokens = dates.map(() => createAlertToken());
    const manageTokenExpiresAt = tokenExpiresInOneYear();

    const rows = departures.map((date, i) => ({
      user_id: userId,
      email: normalizedEmail,
      origin_code: normalizedOrigin,
      origin_label: normalizedOriginLabel,
      destination_code: normalizedDestination,
      destination_label: normalizedDestinationLabel,
      departure_date: date,
      return_date: returns[i],
      trip_type: normalizedTripType,
      adults: normalizedAdults,
      children: normalizedChildren,
      infants: normalizedInfants,
      cabin_class: normalizedCabinClass,
      base_price: null,
      target_price: normalizedTargetPrice,
      threshold_percent: normalizedThreshold,
      last_checked_price: null,
      lowest_price_seen: null,
      last_checked_at: null,
      manage_token_hash: hashAlertToken(tokens[i]),
      manage_token_expires_at: manageTokenExpiresAt,
      notify_email: wantsEmail,
      notify_push: wantsPush,
      status: "active",
      last_mail_status: null,
      error_count: 0,
    }));
    // A single INSERT, not one request per date. Map each confirmation
    // token by date; the database need not return rows in input order.
    const { data, error } = await supabase.from("flight_price_alerts")
      .insert(batch ? rows : rows[0]).select("id,departure_date,return_date");

    if (error || !data?.length) {
      if (error?.code === "23505") return NextResponse.json({ error: "Bu tarih zaten kayıtlı." }, { status: 409 });
      return NextResponse.json({ error: "Alarm kaydedilemedi." }, { status: 500 });
    }
    data.sort((a, b) => a.departure_date.localeCompare(b.departure_date)
      || (a.return_date || "").localeCompare(b.return_date || ""));
    const ids = data.map(row => row.id);
    const rollback = async () => {
      const result = await supabase.from("flight_price_alerts").delete().eq("email", normalizedEmail).in("id", ids);
      return result.error ? NextResponse.json({ error: "Kayıt durumu belirsiz. Alarm listesini yenile." }, { status: 503 }) : null;
    };
    if (data.length !== dates.length || data.some((row, index) => row.departure_date !== departures[index]
      || (row.return_date ?? null) !== returns[index])) {
      return (await rollback()) ?? NextResponse.json({ error: "Kayıt tarihleri doğrulanamadı." }, { status: 503 });
    }
    // A concurrent request may have used the same dates or remaining slots
    // after the first read. Recheck before sending a confirmation.
    const concurrentConflict = await alertSlotConflict(supabase, selection, ids);
    if (concurrentConflict) {
      return (await rollback()) ?? NextResponse.json({ error: concurrentConflict.error }, { status: concurrentConflict.status });
    }

    // Onay e-postasi YALNIZ e-posta kanali secildiyse gonderilir.
    // Push-only kullaniciya alarm olusturma e-postasi GONDERILMEZ.
    let confirmationMailOk: boolean | null = null;
    if (effectiveEmail) {
      const confirmations = departures.map((date, index) => ({
        departureDate: date,
        returnDate: returns[index],
        unsubscribeLink: makeUnsubscribeLink(ids[index], tokens[index]),
      }));
      const language = request.headers.get("accept-language");
      const subject = batch
        ? `${alertBatchCopy(language).title} · ${normalizedOrigin} → ${normalizedDestination}`
        : priceAlertSubject({ originLabel: normalizedOriginLabel, destinationLabel: normalizedDestinationLabel, type: "created" });
      const emailHtml = generateAlertCreatedEmailHtml({
        language,
        originLabel: normalizedOriginLabel,
        destinationLabel: normalizedDestinationLabel,
        ...confirmations[0],
        additionalDates: confirmations.slice(1),
      });

      const mailRes = await sendMailAndLog({
        supabase,
        to: normalizedEmail,
        subject,
        html: emailHtml,
        category: "price_alert_created",
        referenceType: "flight_price_alert",
        referenceId: ids[0],
        idempotencyKey: `alert-created/${ids[0]}`,
      });
      confirmationMailOk = Boolean(mailRes.success) && mailRes.providerId !== "mock";

      if (!confirmationMailOk && !effectivePush) {
        // Yalniz e-posta secilmis ve onay e-postasi gonderilememis:
        // alarm guvenli sekilde geri alinir.
        const uncertain = await rollback();
        if (uncertain) return uncertain;
        return NextResponse.json({ error: "Onay e-postası gönderilemedi; alarm oluşturulmadı. Lütfen daha sonra tekrar deneyin." }, { status: 503 });
      }

      // created_sent YALNIZ e-posta gercekten gonderildiyse yazilir.
      await supabase.from("flight_price_alerts").update({
        last_mail_status: confirmationMailOk ? "created_sent" : "created_failed",
        last_error_message: confirmationMailOk ? null : "Onay e-postası gönderilemedi.",
        last_error_at: confirmationMailOk ? null : new Date().toISOString(),
      }).in("id", ids);
    }

    // Kullaniciya donen mesaj GERCEKTEN etkin kanallari soyler.
    let message: string;
    if (!effectiveEmail && !effectivePush) {
      message = "Fiyat alarmın kaydedildi. Genel bildirim tercihlerinde seçtiğin kanallar kapalı; bu kanalları açana kadar bildirim gönderilmeyecek.";
    } else if (effectiveEmail && effectivePush) {
      message = confirmationMailOk
        ? "Fiyat alarmın kuruldu. Onay e-postası gönderildi; fiyat düşünce e-posta ve telefon bildirimi alacaksın."
        : "Fiyat alarmın kuruldu ve telefon bildirimi aktif.";
    } else if (effectiveEmail) {
      message = "Fiyat alarmın kuruldu. Onay e-postası gönderildi; fiyat düşünce e-posta alacaksın.";
    } else {
      message = "Fiyat alarmın kuruldu. Fiyat düşünce telefon bildirimi alacaksın (e-posta bildirimi kapalı).";
    }

    return NextResponse.json({
      success: true,
      id: ids[0],
      ...(returnBatch ? { createdReturnDates: dates } : batch ? { createdDates: dates } : {}),
      channels: { email: effectiveEmail, push: effectivePush },
      emailConfirmation: confirmationMailOk,
      message,
      warnings: [
        ...(effectiveEmail && confirmationMailOk === false ? ["E-posta gönderimi şu anda doğrulanamadı; telefon bildirimi açık olduğu için alarmın çalışmaya devam ediyor."] : []),
        ...(wantsEmail && !preferences.email ? ["E-posta kanalı genel bildirim tercihlerinde kapalı."] : []),
        ...(wantsPush && !preferences.push ? ["Telefon kanalı genel bildirim tercihlerinde kapalı."] : []),
      ],
    });
  } catch (error) {
    console.error("POST flight-alerts error:", error);
    return NextResponse.json({ error: "Bir hata oluştu." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const supabase = getSupabaseAdmin();
  // Servis kapalıyken boş liste dönmek kullanıcıya "hiç alarmın yok" diye
  // yanlış bilgi verir ve cihazdaki son doğru listenin silinmesine yol açar.
  if (!supabase) {
    return NextResponse.json(
      { error: "Fiyat alarmları şu anda yüklenemiyor. Lütfen tekrar dene." },
      { status: 503 },
    );
  }

  const authHeader = request.headers.get("Authorization");
  if (!authHeader) {
    return NextResponse.json({ error: "Yetkisiz erişim. Oturum gerekli." }, { status: 401 });
  }

  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);

  if (authError || !user) {
    return NextResponse.json({ error: "Oturum gerekli." }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("flight_price_alerts")
    .select("id, user_id, email, origin_code, origin_label, destination_code, destination_label, departure_date, return_date, trip_type, adults, children, infants, cabin_class, currency, base_price, target_price, threshold_percent, last_checked_price, lowest_price_seen, last_notified_price, last_checked_at, last_notified_at, notify_email, notify_push, is_active, status, last_mail_status, last_error_message, last_error_at, error_count, created_at, updated_at")
    .eq("user_id", user.id)
    // DELETE is a soft delete. Exclude its tombstone even if an older cron
    // worker later wrote a stale status value back to this row.
    .is("cancelled_at", null)
    .or("status.is.null,status.neq.cancelled")
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data, supportsReturnDates: true }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
