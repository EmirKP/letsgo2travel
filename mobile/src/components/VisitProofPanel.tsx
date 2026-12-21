import { useRef, useEffect, useState } from "react";
import { useI18n } from "../lib/i18n";
import type { VisitProof } from "../lib/useVisitProof";
import type { VisitSeal } from "../lib/visitSeal";
import { COUNTRY_LIST } from "../data/countries";
import { CountryFlag } from "./CountryFlag";
import "./visit-proof.css";

export function VisitProofPanel({proof,onAward}:{proof: VisitProof; onAward:(seal: VisitSeal, rowIndex: number)=>void}) {
  const {locale,copy,countryName}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==="ro"?ro:copy(tr,en,sq);
  const [message,setMessage]=useState("");
  const [remove,setRemove]=useState("");
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const act=async(action:Parameters<VisitProof["run"]>[0])=>{
    if (proof.busy || !action) return;
    setMessage(""); setRemove("");
    try {
      const result=await proof.run(action);
      if (!mounted.current) return;
      if (action.action==="verify" && result) {
        if (result.created) onAward(result.seal, result.rowIndex);
        else setMessage(t("Bu ülke zaten doğrulandı.","You already verified this country.","E ke verifikuar këtë vend.","Ai verificat deja această țară."));
      } else if(action.action==="remove") setMessage(t("Konum doğrulaması silindi.","Location verification removed.","Verifikimi u fshi.","Verificarea a fost ștearsă."));
    } catch (e) {
      if(!mounted.current)return;
      const error=e as {message?:string;status?:number;code?:string};
      setMessage(error.message==="permission" ? t("Konum alınamadı. Telefonunun konum iznini kontrol et.","Check location access and try again.","Kontrollo lejen e vendndodhjes.","Verifică accesul la locație.")
      :error.message==="inaccurate" || error.status===422 ? t("Konum veya ağ ülkesi doğrulanamadı. Sınıra yakınsan ya da VPN kullanıyorsan daha sonra dene.","Location or network country unclear. Try later if near a border or using a VPN.","Vendndodhja ose rrjeti nuk u verifikua. Provo më vonë pa VPN dhe larg kufirit.","Locația sau țara rețelei nu a fost confirmată. Încearcă mai târziu, fără VPN sau departe de graniță.")
      :error.status===429 ? t("Kısa sürede çok fazla deneme yapıldı. Daha sonra tekrar dene.","Too many recent attempts. Try later.","Shumë përpjekje. Provo më vonë.","Prea multe încercări. Revino mai târziu.")
      :t("İşlem doğrulanamadı. Bağlantını ve damgalarını kontrol et.","Could not confirm. Check your connection and stamps.","Kontrollo lidhjen dhe vulat.","Verifică conexiunea și ștampilele."));
    }
  };
  const cancel=t("Vazgeç","Cancel","Anulo","Anulează");
  return <section className="visit-proof" aria-busy={proof.busy}>
    <strong>{t("Doğrulanmış gezgin","Verified traveller","Udhëtar i verifikuar","Călător verificat")}</strong>
    <p>{t("Dokunduğunda yaklaşık konumun bir kez sunucuda kontrol edilir. Koordinatların saklanmaz. Ülke ve tarih hesabına eklenir. Lig açıksa her farklı ülke 10 puan kazandırır.",
      "Tap to check your approximate location once on the server. Coordinates are not saved. Your account keeps the country and date. Each distinct country counts for 10 points if you join the league.",
      "Prek për një kontroll të vendndodhjes së përafërt në server. Koordinatat nuk ruhen. Në llogari ruhen vendi dhe data. Çdo vend i ndryshëm vlen 10 pikë në ligë.",
      "Apasă pentru o verificare unică a locației aproximative pe server. Coordonatele nu se salvează. Contul păstrează țara și data. Fiecare țară distinctă valorează 10 puncte în ligă.")}</p>
    <button className="primary-wide" type="button" disabled={proof.busy} onClick={()=>void act({action:"verify"})}>
      {proof.busy?t("Kontrol ediliyor…","Checking…","Po kontrollohet…","Se verifică…"):t("Ziyaretimi doğrula","Verify my visit","Verifiko vizitën time","Verifică vizita mea")}
    </button>
    {message&&<p role="status">{message}</p>}
    {proof.seals.length>0&&<details>
      <summary>{t("Ülke rozetlerim","Country badges","Distinktivët","Insigne pe țări")} · {proof.seals.length}</summary>
      {proof.seals.map(row=><div className="visit-proof-row" key={row.code}>
        <strong><CountryFlag code={row.code}/> {countryName(row.code,COUNTRY_LIST.find(c=>c.alpha3===row.code)?.name||row.code)}</strong>
        <label><input type="checkbox" checked={row.visible} disabled={proof.busy}
          onChange={()=>void act({action:"badge",code:row.code,visible:!row.visible})}/>
          {t("Bu ülkenin forumunda rozetimi göster","Show my badge in this country’s forum","Shfaq distinktivin në forumin e vendit","Arată insigna în forumul țării")}</label>
        {typeof row.socialVisible==="boolean"&&<label><input type="checkbox" checked={row.socialVisible} disabled={proof.busy}
          onChange={()=>void act({action:"socialBadge",code:row.code,visible:!row.socialVisible})}/>
          {t("Bu ülkenin etiketlendiği gönderilerde ve yorumlarımda rozetimi göster",
            "Show my badge on my posts and comments tagged with this country",
            "Shfaq distinktivin tim në postimet dhe komentet e mia për këtë vend",
            "Arată insigna mea la postările și comentariile mele despre această țară")}</label>}
        {remove===row.code ? <div>
          <p>{t("Bu konum damgası ve rozeti hesabından silinecek. Lig puanın değişebilir.","This removes your location stamp and badge. Your score may change.","Vula dhe distinktivi do të fshihen. Pikët mund të ndryshojnë.","Se vor șterge ștampila și insigna. Punctajul se poate schimba.")}</p>
          <button type="button" disabled={proof.busy} onClick={()=>setRemove("")}>{cancel}</button>
          <button type="button" disabled={proof.busy} onClick={()=>void act({action:"remove",code:row.code})}>{t("Sil","Delete","Fshi","Șterge")}</button>
        </div>:<button type="button" disabled={proof.busy} onClick={()=>setRemove(row.code)}>{t("Doğrulamayı kaldır","Remove verification","Hiq verifikimin","Elimină verificarea")}</button>}
      </div>)}
    </details>}
  </section>;
}
