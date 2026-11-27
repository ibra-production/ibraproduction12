/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { About } from './components/About';
import { Services } from './components/Services';
import { Portfolio } from './components/Portfolio';
import { VideosSection } from './components/VideosSection';
import { PackagesSection } from './components/PackagesSection';
import { OffersSection } from './components/OffersSection';
import { TestimonialsSection } from './components/TestimonialsSection';
import { WhyUsSection } from './components/WhyUsSection';
import { ContactSection } from './components/ContactSection';
import { Footer } from './components/Footer';
import { WhatsAppFloat } from './components/WhatsAppFloat';
import { BookingModal } from './components/BookingModal';
import { AdminLogin } from './components/AdminLogin';
import { AdminDashboard } from './components/AdminDashboard';
import WeddingDashboard from './components/wedding/WeddingDashboard';
import WeddingRouter from './components/wedding/WeddingRouter';
import { AvailabilityChecker } from './components/AvailabilityChecker';
import { PackageCustomizer } from './components/PackageCustomizer';
import { ClientExperience } from './components/ClientExperience';
import { ClientPortal } from './components/ClientPortal';
import { ClientTrackingButton } from './components/ClientTrackingButton';
import { MotionFX } from './components/MotionFX';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';
import { MobileBottomNav } from './components/MobileBottomNav';
import { AgencyExperience } from './components/AgencyExperience';
import { QuickActions, ContactShortcut } from './components/QuickActions';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { GroomDossierModal } from './components/GroomDossierModal';
import { ServiceItem, PackageItem, IbraEvent } from './types';

function MainContent() {
  const { currentUser, settings, language } = useApp();

  useEffect(() => {
    const ua = navigator.userAgent || '';
    const queryTv = new URLSearchParams(window.location.search).get('tv') === '1';
    const tvUa = /Android TV|SMART-TV|SmartTV|GoogleTV|BRAVIA|AFT[SB]?|KOSCOM/i.test(ua);
    document.documentElement.classList.toggle('tv-mode', queryTv || tvUa);
    document.body.classList.toggle('tv-mode', queryTv || tvUa);

    return () => {
      document.documentElement.classList.remove('tv-mode');
      document.body.classList.remove('tv-mode');
    };
  }, []);
  const maintenance = settings.maintenanceMode === true;

  const checkIsAdminPath = () => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const params = new URLSearchParams(window.location.search);
    return path === '/admin' || path.startsWith('/admin/') || params.get('admin') === '1';
  };

  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => checkIsAdminPath());

  const isWeddingRoute =
    typeof window !== 'undefined' &&
    window.location.pathname.toLowerCase().startsWith('/wedding');

  useEffect(() => {
    const handleLocationChange = () => {
      setIsAdminRoute(checkIsAdminPath());
    };
    window.addEventListener('popstate', handleLocationChange);
    return () => window.removeEventListener('popstate', handleLocationChange);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('booking') === '1') setBookingModalOpen(true);
    if (params.get('tracking') === '1') {
      window.setTimeout(() => document.querySelector<HTMLButtonElement>('[data-client-tracking]')?.click(), 250);
    }
  }, []);

  useEffect(() => {
    if (isAdminRoute) {
      document.title = 'لوحة الإدارة التنفيذية | IBRA PRODUCTION CMS';
      document.documentElement.lang = 'ar';
      document.documentElement.dir = 'rtl';
      return;
    }
    const title =
      language === 'ar'
        ? 'منصة إبرا للحجوزات | Ibra Production'
        : language === 'fr'
          ? 'Plateforme de réservation Ibra | Ibra Production'
          : 'Ibra Booking Platform | Ibra Production';
    document.title = title;
    const description =
      language === 'ar'
        ? 'منصة إبرا للحجوزات الرسمية — احجز خدمات التصوير والفيديو وتنظيم الأعراس والمناسبات مع Ibra Production في الجزائر.'
        : language === 'fr'
          ? 'Plateforme officielle de réservation Ibra Production pour la photographie, la vidéo et l’organisation des mariages et événements en Algérie.'
          : 'Official Ibra Production booking platform for photography, videography, weddings and events in Algeria.';
    let meta = document.querySelector('meta[name="description"]') as HTMLMetaElement | null;
    if (!meta) { meta = document.createElement('meta'); meta.name = 'description'; document.head.appendChild(meta); }
    meta.content = description;
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  }, [settings, language, isAdminRoute]);

  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [selectedGroomEvent, setSelectedGroomEvent] = useState<IbraEvent | null>(null);
  const [selectedService, setSelectedService] = useState<ServiceItem | null>(null);
  const [selectedPackage, setSelectedPackage] = useState<PackageItem | null>(null);

  const handleOpenBookingWithService = (service: ServiceItem) => {
    setSelectedService(service);
    setSelectedPackage(null);
    setBookingModalOpen(true);
  };

  const handleOpenBookingWithPackage = (pkg: PackageItem) => {
    setSelectedPackage(pkg);
    setSelectedService(null);
    setBookingModalOpen(true);
  };

  // DEDICATED ADMIN ROUTE (Only accessible via https://ibraprod.online/admin)
  if (isAdminRoute) {
    if (currentUser) {
      return (
        <div className="min-h-screen bg-neutral-950 text-neutral-100">
          <AdminDashboard
            onClose={() => {
              window.history.pushState({}, '', '/');
              setIsAdminRoute(false);
            }}
          />
        </div>
      );
    }
    return (
      <AdminLogin
        isOpen={true}
        onClose={() => {
          window.history.pushState({}, '', '/');
          setIsAdminRoute(false);
        }}
        onLoginSuccess={() => {
          setIsAdminRoute(true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 selection:bg-amber-500 selection:text-neutral-950">
      <MotionFX />
      <ClientPortal />
      <ClientTrackingButton />
      <Navbar
        onOpenBooking={() => {
          setSelectedService(null);
          setSelectedPackage(null);
          setBookingModalOpen(true);
        }}
        onOpenBarcodeScanner={() => setBarcodeScannerOpen(true)}
      />

      {isWeddingRoute ? (
        <main className="pt-20 sm:pt-24">
          <WeddingRouter />
        </main>
      ) : maintenance ? (
        <main className="min-h-screen flex items-center justify-center px-6 bg-neutral-950">
          <div className="max-w-xl text-center">
            <div className="w-20 h-20 mx-auto mb-7 rounded-3xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 text-3xl font-bold">I</div>
            <h1 className="text-3xl sm:text-5xl font-bold text-white font-cinzel mb-5">
              {language === 'ar' ? 'الموقع قيد الصيانة' : language === 'fr' ? 'Site en maintenance' : 'Website under maintenance'}
            </h1>
            <p className="text-neutral-400 leading-8">
              {language === 'ar' ? 'نعمل على تطوير الموقع وتحسين تجربة العملاء. سنعود قريباً.' : language === 'fr' ? 'Nous améliorons actuellement le site et l’expérience client. À bientôt.' : 'We are improving the website and client experience. We will be back soon.'}
            </p>
          </div>
        </main>
      ) : (
        <main>
          <Hero onOpenBooking={() => setBookingModalOpen(true)} />
          <QuickActions onOpenBooking={() => setBookingModalOpen(true)} />
          <About />
          <Services onSelectService={handleOpenBookingWithService} />
          <AvailabilityChecker onOpenBooking={() => setBookingModalOpen(true)} />
          <AgencyExperience onOpenBooking={() => setBookingModalOpen(true)} />
          <Portfolio />
          <VideosSection />
          <OffersSection onOpenBooking={() => setBookingModalOpen(true)} />
          <PackagesSection onSelectPackage={handleOpenBookingWithPackage} />
          <PackageCustomizer onOpenBooking={() => setBookingModalOpen(true)} />
          <TestimonialsSection />
          <WhyUsSection />
          <ClientExperience onOpenBooking={() => setBookingModalOpen(true)} />
          <ContactSection />
        </main>
      )}

      <Footer />
      <WhatsAppFloat />
      <ContactShortcut />
      <MobileBottomNav onOpenBooking={() => { setSelectedService(null); setSelectedPackage(null); setBookingModalOpen(true); }} />
      <PwaInstallPrompt />

      <BookingModal
        isOpen={bookingModalOpen}
        onClose={() => setBookingModalOpen(false)}
        preselectedService={selectedService}
        preselectedPackage={selectedPackage}
      />

      <BarcodeScannerModal
        isOpen={barcodeScannerOpen}
        onClose={() => setBarcodeScannerOpen(false)}
        onSelectEvent={(ev) => setSelectedGroomEvent(ev)}
      />

      {selectedGroomEvent && (
        <GroomDossierModal
          event={selectedGroomEvent}
          onClose={() => setSelectedGroomEvent(null)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <MainContent />
    </AppProvider>
  );
}

