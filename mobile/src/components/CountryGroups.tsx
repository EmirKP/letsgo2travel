import { useMemo, useRef, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { availableGroupName, groupNameLength, readCountryGroups, writeCountryGroups, type CountryGroup } from '../lib/countryGroups';
import { useI18n } from '../lib/i18n';
import { normalizeSearchText } from '../lib/searchText';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import './country-groups.css';

function read(owner?: string | null) {
  try { return readCountryGroups(owner); } catch { return null; }
}

export function CountryGroups({ ownerId, countries }: { ownerId?: string | null; countries: readonly string[] }) {
  const { locale, copy, countryName } = useI18n();
  const t = (tr:string,en:string,sq:string,ro:string) => locale === 'ro' ? ro : copy(tr,en,sq);
  const [groups, setGroups] = useState(() => read(ownerId));
  const [opened, setOpened] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [draft, setDraft] = useState<CountryGroup>({ name:'', codes:[] });
  const [query, setQuery] = useState('');
  const summary = useRef<HTMLElement>(null);
  const names = useMemo(() => {
    const result = new Map<string,string>();
    if (opened) for (const row of COUNTRY_LIST) result.set(row.alpha3, countryName(row.alpha3,row.name));
    return result;
  }, [opened,countryName]);
  const options = useMemo(() => {
    if (editing === null) return [];
    const collator = new Intl.Collator(locale);
    return [...names].sort((a,b) => collator.compare(a[1],b[1])).map(([code,name]) => ({
      code, name, search: normalizeSearchText(name + ' ' + code),
    }));
  }, [names,locale,editing]);
  const term = normalizeSearchText(query);
  const results = options.filter(row => row.search.includes(term));
  const visited = new Set(countries);
  const valid = Boolean(groups && editing !== null && availableGroupName(groups,draft.name,editing));
  const finish = () => {
    setEditing(null); setRemoving(null); setFailed(false); setQuery('');
    setDraft({name:'',codes:[]});
    summary.current?.focus();
  };
  const save = (next: CountryGroup[]) => {
    if (!groups) return;
    try {
      setGroups(writeCountryGroups(ownerId,groups,next));
      finish();
    } catch { setFailed(true); }
  };
  const edit = (i: number) => {
    setDraft(groups?.[i] ?? {name:'', codes:[]});
    setQuery(''); setEditing(i); setRemoving(null);
  };
  const cancel = t('Vazgeç','Cancel','Anulo','Renunță');
  const remove = t('Sil','Delete','Fshi','Șterge');
  const inBook = t('Pasaportumda','In my passport','Në pasaportën time','În pașaportul meu');
  const heading = t('Ülke koleksiyonlarım','My country collections','Koleksionet e shteteve','Colecțiile mele de țări');
  return <details className="cg-book" onToggle={e => setOpened(e.currentTarget.open)}>
    <summary ref={summary}>{heading}{groups?.length ? ' · '+groups.length : ''}</summary>
    {opened && <div className="cg-content">
      <p>{t('Pasaportuna eklenen ülkeler otomatik işaretlenir. Koleksiyonların bu cihazda kalır ve lig puanını etkilemez.',
        'Countries in your passport are marked automatically. Collections stay on this device and do not affect your league score.',
        'Shtetet në pasaportë shënohen automatikisht. Koleksionet mbeten në pajisje dhe nuk ndikojnë në pikët e ligës.',
        'Țările din pașaport se bifează automat. Colecțiile rămân pe dispozitiv și nu schimbă punctajul din ligă.')}</p>
      {groups && editing === null && <>
        {groups.map((group,i) => {
          const done = group.codes.filter(code=>visited.has(code)).length;
          return <div className="cg-route" key={group.name}>
            <div className="cg-title"><strong dir="auto">{group.name}</strong><b>{done}/{group.codes.length}</b></div>
            <progress aria-label={group.name} value={done} max={group.codes.length}/>
            <ul>{group.codes.map(code => <li key={code} data-visited={visited.has(code)}>
              <span aria-hidden="true"><CountryFlag code={code}/></span>{names.get(code)}
              {visited.has(code) && <><Icon name="check" size={16}/><span className="sr-only">{inBook}</span></>}
            </li>)}</ul>
            {removing === i ? <>
              <p role="status">{t('Yalnızca bu koleksiyon silinsin mi?','Delete only this collection?','Të fshihet vetëm ky koleksion?','Ștergi doar această colecție?')}</p>
              <div className="cg-actions">
                <button type="button" onClick={()=>setRemoving(null)}>{cancel}</button>
                <button type="button" onClick={()=>save(groups.filter((_,index)=>index!==i))}>{remove}</button>
              </div>
            </> : <div className="cg-actions">
              <button type="button" onClick={()=>edit(i)}>{t('Düzenle','Edit','Ndrysho','Editează')}<span className="sr-only"> {group.name}</span></button>
              <button type="button" onClick={()=>setRemoving(i)}>{remove}<span className="sr-only"> {group.name}</span></button>
            </div>}
          </div>;
        })}
        <button type="button" className="cg-primary" onClick={()=>edit(-1)}>{t('Yeni koleksiyon','New collection','Koleksion i ri','Colecție nouă')}</button>
      </>}
      {groups && editing !== null && <form onSubmit={event=>{
        event.preventDefault();
        if (valid && draft.codes.length) save(editing === -1 ? [...groups,draft] : groups.map((g,i)=>i===editing ? draft : g));
      }}>
        <label>{t('Koleksiyon adı','Collection name','Emri i koleksionit','Numele colecției')}
          <input type="text" autoComplete="off" maxLength={groupNameLength} required value={draft.name}
            placeholder={t('Örn. Akdeniz kıyıları','e.g. Mediterranean coast','P.sh. Bregdeti mesdhetar','Ex. Coasta Mediteranei')}
            onChange={event=>setDraft({...draft,name:event.target.value})}/>
        </label>
        {!valid && draft.name.trim() && <p role="alert">{t('Başka bir ad seç.','Choose a different name.','Zgjidh një emër tjetër.','Alege alt nume.')}</p>}
        <label>{t('Ülke ara','Search countries','Kërko shtete','Caută țări')}
          <input type="search" autoComplete="off" value={query} onChange={e=>setQuery(e.target.value)}
            onKeyDown={event=>{
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.querySelector<HTMLInputElement>('input[type=checkbox]')?.focus();
            }}/>
        </label>
        <div className="cg-options">
          {results.map(({code,name})=><label key={code}>
            <span aria-hidden="true"><CountryFlag code={code}/></span>{name}
            <input type="checkbox" value={code} checked={draft.codes.includes(code)}
              onChange={e=>setDraft({...draft,codes:e.target.checked ? [...draft.codes,code] : draft.codes.filter(c=>c!==code)})}/>
          </label>)}
          {!results.length && <p role="status">{t('Ülke bulunamadı.','No countries found.','Nuk u gjet asnjë shtet.','Nicio țară găsită.')}</p>}
        </div>
        <p className="cg-count" role="status">{t('Seçilen ülkeler','Selected countries','Shtetet e zgjedhura','Țări selectate')} · {draft.codes.length}</p>
        <div className="cg-actions">
          <button type="button" onClick={finish}>{cancel}</button>
          <button type="submit" disabled={!valid || !draft.codes.length} className="cg-primary">{t('Kaydet','Save','Ruaj','Salvează')}</button>
        </div>
      </form>}
      {(!groups || failed) && <div role="alert">
        <p>{t('Koleksiyonlara erişilemedi veya liste değişti. Yenilersen taslak silinir.','Could not access collections or the list changed. Reloading discards your draft.',
        'Lista ndryshoi ose nuk hapet. Rifreskimi fshin draftin.','Lista s-a schimbat sau nu e disponibilă. Reîncărcarea șterge schița.')}</p>
        <button type="button" onClick={()=>{setGroups(read(ownerId));finish()}}>{t('Yenile','Reload','Rifresko','Reîncarcă')}</button>
      </div>}
    </div>}
  </details>;
}
