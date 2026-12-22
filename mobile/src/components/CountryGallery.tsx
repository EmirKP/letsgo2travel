import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { CityPhotoCredits } from './CityPhotoCredits';
import { CountryCover } from './CountryCover';
import { Icon } from './Icon';
import { cityDirectory, cityImageSizes } from '../data/cityDestinations';
import { countryPhotos, gallerySlides, type GalleryCity as Slide } from '../data/countryGalleryPhotos';
import './country-gallery.css';

export function CountryGuideGallery({ code, country }: { code: string; country: string }) {
  const { locale } = useI18n();
  const cities = useMemo(() => cityDirectory(locale, true).filter(city => city.countryCode === code), [code, locale]);
  return <CountryGallery key={code + locale} cities={cities} countryCode={code} country={country} showCredits/>;
}

export function CountryGallery({ cities, country, countryCode, showCredits = false }: {
  cities: Slide[]; country: string; countryCode: string; showCredits?: boolean;
}) {
  const { locale, copy } = useI18n();
  const label = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const frame = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [extras, setExtras] = useState<Slide[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reduce, setReduce] = useState(true);
  const group = useMemo(() => countryPhotos(cities, countryCode, locale), [cities, countryCode, locale]);
  const photos = useMemo(() => gallerySlides([...group, ...extras], failed), [group, extras, failed]);
  const current = index % (photos.length || 1);

  useEffect(() => {
    let active = true;
    if (cities.length && group.length < 5) void import('../data/countryGalleryDetails').then(({countrySights}) => {
      if (active) setExtras(countrySights(cities, countryCode, locale));
    }).catch(() => { /* The bundled primary image remains usable. */ });
    return () => { active = false; };
  }, [cities, countryCode, group.length, locale]);

  useEffect(() => {
    const view = frame.current;
    if (!view) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motionChanged = () => setReduce(motion.matches);
    let onScreen = false;
    const visibility = () => setVisible(!document.hidden && onScreen);
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(entries => {
      onScreen = entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= .3);
      visibility();
    }, { threshold: .3 }) : null;
    observer?.observe(view);
    document.addEventListener('visibilitychange', visibility);
    motion.addEventListener?.('change', motionChanged);
    motionChanged();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      motion.removeEventListener?.('change', motionChanged);
    };
  }, []);

  const playing = visible && !paused && !reduce && photos.length > 1;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setIndex((current + 1) % photos.length), 5000);
    return () => window.clearTimeout(timer);
  }, [current, playing, photos.length]);

  if (!photos.length) return <div className="country-gallery">
    <CountryCover code={countryCode} country={country}/>
  </div>;
  const move = (step: number) => {
    setPaused(true);
    setIndex((current + step + photos.length) % photos.length);
  };
  const active = photos[current];
  const previousLabel = label('Önceki fotoğraf', 'Previous photo', 'Fotoja e mëparshme', 'Fotografia anterioară');
  const nextLabel = label('Sonraki fotoğraf', 'Next photo', 'Fotoja tjetër', 'Fotografia următoare');
  return <div className="country-gallery" role="group" aria-label={country}>
    <div className="country-gallery-frame" ref={frame} data-playing={playing}
      onKeyDown={event => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault(); move(event.key === 'ArrowRight' ? 1 : -1);
        }
      }}
      onPointerDown={event => {
        if (!event.isPrimary || (event.target as HTMLElement).closest('button')) return;
        start.current = { x:event.clientX, y:event.clientY };
        setPaused(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerCancel={() => { start.current = null; }}
      onPointerUp={event => {
        if (!event.isPrimary || !start.current) return;
        const dx = event.clientX - start.current.x, dy = event.clientY - start.current.y;
        start.current = null;
        if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.4) move(dx < 0 ? 1 : -1);
      }}>
      {photos.map((slide, i) => <img key={slide.photo} aria-hidden="true" alt="" {...cityImageSizes(slide, 'gallery')} src={slide.photo} data-city={slide.code} draggable={false}
        className={i === current ? 'is-active' : ''} decoding="async" loading={i === current ? 'eager' : 'lazy'}
        onError={() => setFailed(previous => [...previous, slide.photo])}/>)}
      <strong aria-live={paused || reduce ? 'polite' : 'off'}>{active.name}</strong>
      {photos.length > 1 && <>
        <div className="country-gallery-dots" aria-hidden="true">{photos.map((slide,i) =>
          <i key={slide.photo} className={i === current ? 'is-active' : ''}/>)}</div>
        {!reduce && <button type="button" className="country-gallery-pause" onClick={() => setPaused(value => !value)}
          aria-label={paused ? label('Slaytı sürdür', 'Resume slideshow', 'Vazhdo prezantimin', 'Reia prezentarea')
            : label('Slaytı duraklat', 'Pause slideshow', 'Ndalo prezantimin', 'Pune prezentarea pe pauză')}>
          <svg width="17" height="17" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
            <path d={paused ? 'M4 1L15 8L4 15Z' : 'M3 2H7V14H3ZM9 2H13V14H9Z'}/>
          </svg>
        </button>}
        <div className="country-gallery-controls">
          <button type="button" aria-label={previousLabel} onClick={() => move(-1)}><Icon name="back" size={20}/></button>
          <button type="button" aria-label={nextLabel} onClick={() => move(1)}><Icon name="chevron" size={20}/></button>
        </div>
      </>}
    </div>
    <CityPhotoCredits compact destinations={showCredits ? photos : photos.filter(item => !cities.includes(item))}/>
  </div>;
}
