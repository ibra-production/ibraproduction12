import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listCategories, listProviders } from '../../services/wedding/weddingService';
import type { WeddingCategory, WeddingProvider } from '../../types';
import { useApp } from '../../context/AppContext';

type LoadState = 'loading' | 'ready' | 'error';

const DEFAULT_CATEGORIES: WeddingCategory[] = [
  { id: 'cat_photography', slug: 'photography', nameAr: 'التصوير الفوتوغرافي', nameFr: 'Photographie', nameEn: 'Photography', order: 1, isActive: true },
  { id: 'cat_video', slug: 'video', nameAr: 'تصوير الفيديو', nameFr: 'Vidéo', nameEn: 'Videography', order: 2, isActive: true },
  { id: 'cat_planning', slug: 'planning', nameAr: 'تنظيم الأعراس', nameFr: 'Organisation de mariage', nameEn: 'Wedding Planning', order: 3, isActive: true },
  { id: 'cat_beauty', slug: 'beauty', nameAr: 'التجميل والحلاقة', nameFr: 'Beauté et coiffure', nameEn: 'Beauty & Hair', order: 4, isActive: true },
  { id: 'cat_venue', slug: 'venue', nameAr: 'القاعات والفضاءات', nameFr: 'Salles et lieux', nameEn: 'Venues', order: 5, isActive: true },
  { id: 'cat_catering', slug: 'catering', nameAr: 'الطبخ والحلويات', nameFr: 'Traiteur et pâtisserie', nameEn: 'Catering & Sweets', order: 6, isActive: true },
  { id: 'cat_decor', slug: 'decor', nameAr: 'الديكور والتزيين', nameFr: 'Décoration', nameEn: 'Decor', order: 7, isActive: true },
  { id: 'cat_music', slug: 'music', nameAr: 'الموسيقى والتنشيط', nameFr: 'Musique et animation', nameEn: 'Music & Entertainment', order: 8, isActive: true },
];

export default function WeddingServices() {
  const { language } = useApp();
  const isAr = language === 'ar';
  const isFr = language === 'fr';

  const [cats, setCats] = useState<WeddingCategory[]>([]);
  const [providers, setProviders] = useState<WeddingProvider[]>([]);
  const [catsState, setCatsState] = useState<LoadState>('loading');
  const [provState, setProvState] = useState<LoadState>('loading');
  const [catFilter, setCatFilter] = useState('');
  const [wilaya, setWilaya] = useState('');
  const providersRef = useRef<HTMLDivElement | null>(null);
  const displayCats = cats.length > 0 ? cats : DEFAULT_CATEGORIES;
  const usingDefaultCategories = cats.length === 0;

  useEffect(() => {
    let alive = true;
    setCatsState('loading');
    listCategories(true)
      .then(list => {
        if (!alive) return;
        setCats(list);
        setCatsState('ready');
      })
      .catch(() => {
        if (!alive) return;
        // Keep the public catalog usable if Firestore category reads are denied
        // or temporarily unavailable; DEFAULT_CATEGORIES are display-only.
        setCats([]);
        setCatsState('ready');
      });
    setProvState('loading');
    listProviders({ activeOnly: true, verifiedOnly: true })
      .then(list => {
        if (!alive) return;
        setProviders(list);
        setProvState('ready');
      })
      .catch(() => {
        if (alive) setProvState('error');
      });
    return () => {
      alive = false;
    };
  }, []);

  const catName = (c: WeddingCategory) =>
    (isAr ? c.nameAr : isFr ? c.nameFr : c.nameEn) || c.slug;

  const filtered = useMemo(
    () =>
      providers.filter(
        p =>
          (catFilter ? p.categoryId === catFilter : true) &&
          (wilaya ? p.wilaya === wilaya : true),
      ),
    [providers, catFilter, wilaya],
  );

  const browseCategory = (id: string) => {
    setCatFilter(id);
    providersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const t = {
    eyebrow: isAr ? 'كتالوج الخدمات' : isFr ? 'Catalogue de services' : 'Service Catalog',
    title: isAr ? 'خدمات الأعراس' : isFr ? 'Services de mariage' : 'Wedding Services',
    subtitle: isAr
      ? 'تصفّح جميع فئات وخدمات الأعراس المتاحة قربك.'
      : isFr
        ? 'Parcourez toutes les catégories et services de mariage disponibles près de chez vous.'
        : 'Browse all wedding service categories and providers available near you.',
    categoriesTitle: isAr ? 'فئات الخدمات' : isFr ? 'Catégories de services' : 'Service Categories',
    browse: isAr ? 'تصفّح المزوّدين' : isFr ? 'Voir les prestataires' : 'Browse providers',
    providersTitle: isAr ? 'المزوّدون الموثّقون' : isFr ? 'Prestataires vérifiés' : 'Verified Providers',
    allCategories: isAr ? 'كل الفئات' : isFr ? 'Toutes les catégories' : 'All categories',
    wilayaPlaceholder: isAr ? 'الولاية' : isFr ? 'Wilaya' : 'Wilaya',
    loading: isAr ? 'جارٍ التحميل…' : isFr ? 'Chargement…' : 'Loading…',
    catsError: isAr
      ? 'تعذّر تحميل الفئات. يرجى المحاولة لاحقاً.'
      : isFr
        ? 'Impossible de charger les catégories. Réessayez plus tard.'
        : 'Could not load categories. Please try again later.',
    provError: isAr
      ? 'تعذّر تحميل المزوّدين. يرجى المحاولة لاحقاً.'
      : isFr
        ? 'Impossible de charger les prestataires. Réessayez plus tard.'
        : 'Could not load providers. Please try again later.',
    noCats: isAr
      ? 'لم تُضبط أي فئات خدمات بعد.'
      : isFr
        ? 'Aucune catégorie configurée pour le moment.'
        : 'No service categories configured yet.',
    noProviders: isAr
      ? 'لا يوجد مزوّدون موثّقون في هذا التصنيف حالياً.'
      : isFr
        ? 'Aucun prestataire vérifié dans cette catégorie pour le moment.'
        : 'No verified providers in this category yet.',
    verified: isAr ? 'موثّق' : isFr ? 'Vérifié' : 'Verified',
    registerPrompt: isAr
      ? 'هل تقدم خدمات الأعراس؟ سجّل كمقدم خدمة'
      : isFr
        ? 'Vous proposez des services de mariage ? Inscrivez-vous comme prestataire'
        : 'Do you offer wedding services? Register as a provider',
    registerCta: isAr ? 'سجّل الآن' : isFr ? "S'inscrire" : 'Register',
  };

  return (
    <div className="wedding-shell min-h-screen text-neutral-100">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        <header className="mb-10 sm:mb-14 text-center">
          <p className="text-xs sm:text-sm tracking-[0.3em] uppercase wedding-gold mb-3">
            {t.eyebrow}
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold text-white font-cinzel leading-tight">
            {t.title}
          </h1>
          <p className="mt-4 text-neutral-400 max-w-2xl mx-auto leading-relaxed">
            {t.subtitle}
          </p>
        </header>

        <section className="mb-12 sm:mb-16">
          <h2 className="text-xl sm:text-2xl font-bold text-amber-400 mb-6">
            {t.categoriesTitle}
          </h2>
          {catsState === 'loading' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-neutral-800 bg-neutral-900/60 h-24 animate-pulse"
                />
              ))}
            </div>
          )}
          {catsState === 'error' && (
            <div className="wedding-card text-red-300">{t.catsError}</div>
          )}
          {catsState === 'ready' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {displayCats.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => browseCategory(c.id)}
                  className="wedding-cat-card flex flex-col items-start gap-3 text-start"
                >
                  <span className="text-lg font-bold text-white">{catName(c)}</span>
                  <span className="text-sm wedding-gold">{t.browse} ←</span>
                </button>
              ))}
            </div>
          )}
          {catsState === 'ready' && usingDefaultCategories && (
            <p className="mt-4 text-sm text-neutral-400">
              {isAr
                ? 'نعرض الفئات الافتراضية مؤقتاً إلى حين إضافة الفئات الفعلية من لوحة الإدارة.'
                : isFr
                  ? 'Les catégories par défaut sont affichées en attendant leur configuration dans le panneau d’administration.'
                  : 'Default categories are shown until real categories are configured in the admin panel.'}
            </p>
          )}
        </section>

        <section ref={providersRef} className="scroll-mt-6">
          <h2 className="text-xl sm:text-2xl font-bold text-amber-400 mb-6">
            {t.providersTitle}
          </h2>

          <div className="flex flex-col sm:flex-row gap-3 mb-6">
            <select
              value={catFilter}
              onChange={e => setCatFilter(e.target.value)}
              className="bg-neutral-900 border border-neutral-800 rounded-lg p-2.5 text-neutral-100 focus:border-amber-500 focus:outline-none"
            >
              <option value="">{t.allCategories}</option>
              {displayCats.map(c => (
                <option key={c.id} value={c.id}>
                  {catName(c)}
                </option>
              ))}
            </select>
            <input
              value={wilaya}
              onChange={e => setWilaya(e.target.value)}
              placeholder={t.wilayaPlaceholder}
              className="bg-neutral-900 border border-neutral-800 rounded-lg p-2.5 text-neutral-100 focus:border-amber-500 focus:outline-none sm:max-w-xs"
            />
          </div>

          {provState === 'loading' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-neutral-800 bg-neutral-900/60 h-28 animate-pulse"
                />
              ))}
            </div>
          )}
          {provState === 'error' && (
            <div className="wedding-card text-red-300">{t.provError}</div>
          )}
          {provState === 'ready' && filtered.length === 0 && (
            <div className="wedding-card text-neutral-400">{t.noProviders}</div>
          )}
          {provState === 'ready' && filtered.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map(p => (
                <a
                  key={p.id}
                  href={`/wedding/providers/${p.id}`}
                  className="wedding-card block"
                >
                  <div className="font-bold text-white">{p.businessName}</div>
                  <div className="text-sm text-neutral-400 mt-1">
                    {p.wilaya} - {p.commune}
                  </div>
                  {typeof p.priceDZD === 'number' && p.priceDZD > 0 && (
                    <div className="text-amber-400 mt-2">{p.priceDZD} DZD</div>
                  )}
                  {p.isVerified && (
                    <div className="text-xs text-green-400 mt-2">{t.verified}</div>
                  )}
                </a>
              ))}
            </div>
          )}
        </section>

        <section className="mt-12 sm:mt-16">
          <div className="wedding-card flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <p className="text-neutral-200">{t.registerPrompt}</p>
            <a
              href="/wedding/provider/register"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-amber-500 text-black font-bold hover:bg-amber-400 transition-colors"
            >
              {t.registerCta}
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}