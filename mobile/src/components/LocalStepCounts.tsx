import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { actions, readStepCounts, setStepCountsEnabled, type StepAction, type StepGroup } from '../lib/localStepCounts';
import './local-step-counts.css';

export function LocalStepCounts({ setup = false }: { setup?: boolean }) {
  const { copy, locale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [totals, setTotals] = useState(readStepCounts);
  const [error, setError] = useState(false);
  const groups: Record<StepGroup, string> = {
    welcome: t('İlk kurulum', 'Setup', 'Konfigurimi', 'Configurare'),
    practice: t('Örnek rota', 'Practice route', 'Shembulli', 'Traseu demonstrativ'),
    planner: t('Rota planlama', 'Route planner', 'Planifikimi', 'Planificare'),
  };
  const labels: Record<StepAction, string> = {
    next: t('İleri', 'Next', 'Para', 'Înainte'),
    back: t('Geri', 'Back', 'Prapa', 'Înapoi'),
    retry: t('Hata', 'Error', 'Gabim', 'Eroare'),
    exit: t('Çıkış', 'Exit', 'Dalje', 'Ieșire'),
  };
  const results = totals && (Object.keys(groups) as StepGroup[]).flatMap(group => totals[group].flatMap((row, i) => {
    const values = actions.filter(action => row[action] > 0).map(action => labels[action] + ' ' + row[action]);
    return values.length ? [<li key={group + i}><strong>{groups[group]} · {i + 1}</strong><span>{values.join(' · ')}</span></li>] : [];
  }));
  return <details className="local-step-counts" onToggle={e => { if (e.currentTarget.open) setTotals(readStepCounts()); }}>
    <summary>{t('Cihazdaki adım sayaçları', 'On-device step counts', 'Numëruesit e hapave në pajisje', 'Contoare de pași pe dispozitiv')}</summary>
    <p>{t(
      'Kurulum, örnek rota ve planlamada ilerleme, geri dönme, hata ve çıkış sayıları yalnız bu cihazda tutulur. Kimlik ve rota bilgisi kaydedilmez. Kapatınca sayılar silinir.',
      'Counts of next, back, errors and exits during setup, practice and planning stay on this device. No identity or route details. Turning this off erases counts.',
      'Numrat e hapave para, prapa, gabimeve dhe daljeve në konfigurim, shembull e planifikim ruhen vetëm në pajisje. Pa identitet ose itinerar. Çaktivizimi i fshin.',
      'Numărul de avansări, reveniri, erori și ieșiri din configurare, exemplu și planificare rămâne pe acest dispozitiv. Fără identitate sau trasee. Dezactivarea șterge contoarele.'
    )}</p>
    <label><input type="checkbox" checked={!!totals} onChange={e => {
      const success = setStepCountsEnabled(e.target.checked);
      setError(!success);
      if (success) setTotals(readStepCounts());
    }}/>{t('Bu cihazda say', 'Count on this device', 'Numëro në këtë pajisje', 'Numără pe acest dispozitiv')}</label>
    {error && <p role="alert">{t('Tercih kaydedilemedi. Tekrar dene.', 'Could not save this setting. Try again.', 'Cilësimi nuk u ruajt. Provo sërish.', 'Preferința nu a fost salvată. Reîncearcă.')}</p>}
    {!setup && results && (results.length > 0 ? <ul>{results}</ul> :
      <p>{t('Bir adımı denedikten sonra buraya dön.', 'Try a step and return here.', 'Provo një hap dhe kthehu këtu.', 'Încearcă un pas și revino aici.')}</p>)}
  </details>;
}
