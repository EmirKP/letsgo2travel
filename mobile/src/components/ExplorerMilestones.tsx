import { useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { continentNames, continentProgress, heritageSites, readMilestones, updateMilestones } from '../lib/explorerMilestones';
import { useI18n } from '../lib/i18n';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import './explorer-milestones.css';

export function ExplorerMilestones({ ownerId, countries }: { ownerId?: string | null; countries: readonly string[] }) {
  const { locale, copy } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const index = ({ tr: 0, en: 1, sq: 2, ro: 3 } as const)[locale];
  const [settings, setSettings] = useState(() => {
    try { return readMilestones(ownerId); } catch { return null; }
  });
  const [error, setError] = useState(!settings);
  const [draft, setDraft] = useState(settings?.goal?.toString() || '');
  const update = (change: Parameters<typeof updateMilestones>[1]) => {
    try {
      const next = updateMilestones(ownerId, change);
      setSettings(next);
      if ('goal' in change) setDraft(next.goal?.toString() || '');
      setError(false);
    } catch { setError(true); }
  };
  const progress = continentProgress(countries);
  const reached = progress.filter(region => region.count > 0).length;
  const count = progress.reduce((n, region) => n + region.count, 0);
  const goal = settings?.goal;
  const label = t('Hedefim ve kıtalar', 'Goal and continents', 'Synimi dhe kontinentet', 'Obiectiv și continente');
  const goalLabel = t('Ülke hedefim', 'Country goal', 'Synimi për shtete', 'Numărul de țări dorit');
  const privacy = t('Bu cihazda saklanır. Lig puanını etkilemez.', 'Saved on this device. No league points.', 'Ruhet në pajisje. Nuk jep pikë lige.', 'Se salvează pe dispozitiv. Nu aduce puncte în ligă.');
  const failure = t('Bu cihazdaki hedeflere erişilemiyor.', 'Cannot access goals on this device.', 'Synimet nuk hapen në pajisje.', 'Obiectivele de pe dispozitiv nu pot fi accesate.');
  const valid = /^\d{1,3}$/.test(draft) && Number(draft) > 0 && Number(draft) <= COUNTRY_LIST.length;

  return <>
    <details>
      <summary>{label} · {reached}/{progress.length}</summary>
      <div className="ec-goals">
        <p>{privacy}</p>
        {!!goal && <div className="ec-personal" role="status">
          <span><Icon name={count >= goal ? 'trophy' : 'flag'} size={18}/>
            {count >= goal ? t('Hedefine ulaştın', 'Goal reached', 'E arrite synimin', 'Obiectiv atins') : goalLabel}
            <b>{count}/{goal}</b>
          </span>
          <progress value={Math.min(count, goal)} max={goal} aria-label={goalLabel}/>
        </div>}
        {settings && <form onSubmit={event => { event.preventDefault(); if (valid) update({goal: Number(draft)}); }}>
          <label>{goalLabel}
            <input type="number" inputMode="numeric" required min={1} max={COUNTRY_LIST.length} step={1}
              placeholder={'1–' + COUNTRY_LIST.length} value={draft} onChange={e => setDraft(e.target.value)}/>
          </label>
          <button type="submit" disabled={!valid || Number(draft) === goal}>{t('Kaydet', 'Save', 'Ruaj', 'Salvează')}</button>
          {!!goal && <button type="button" aria-label={t('Hedefi kaldır', 'Clear goal', 'Hiq synimin', 'Elimină obiectivul')}
            onClick={() => update({goal: null})}><Icon name="trash" size={18}/></button>}
        </form>}
        {error && <p role="alert">{failure}</p>}
        <p>{t('Pasaportundaki ülke ve bölgeler', 'Countries and territories in your passport', 'Shtete dhe territore në pasaportën tënde', 'Țări și teritorii din pașaport')}</p>
        <ul>{progress.map(({key, count, total}) => <li key={key} data-earned={count > 0}>
          <Icon name={count === total ? 'trophy' : count > 0 ? 'check' : 'globe'} size={16}/>
          {continentNames[key][index]}<b>{count}/{total}</b>
        </li>)}</ul>
      </div>
    </details>
    <details>
      <summary>{t('Tarihî yapılar', 'Historic landmarks', 'Monumente historike', 'Monumente istorice')} · {settings?.sites.length ?? 0}/{heritageSites.length}</summary>
      <p>{privacy}</p>
      {heritageSites.map(site => <label key={site[0]} className="ec-landmark">
        <CountryFlag code={site[1]}/>{site[2 + index]}
        <input type="checkbox" disabled={!settings} checked={settings?.sites.includes(site[0]) ?? false}
          onChange={e => update({ site: site[0], selected: e.target.checked })}/>
      </label>)}
      {error && <p role="alert">{failure}</p>}
    </details>
  </>;
}
