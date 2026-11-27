import React from 'react';
import '../../wedding.css';
import WeddingDashboard from './WeddingDashboard';
import WeddingPlanner from './WeddingPlanner';
import WeddingServices from './WeddingServices';
import WeddingProviderDetail from './WeddingProviderDetail';
import WeddingBudgetPlanner from './WeddingBudgetPlanner';
import WeddingProviderRegistration from './WeddingProviderRegistration';
import WeddingProviderDashboard from './WeddingProviderDashboard';
import WeddingProviderCalendar from './WeddingProviderCalendar';
import WeddingCustomerBooking from './WeddingCustomerBooking';
import WeddingProviderBookings from './WeddingProviderBookings';
import WeddingCustomerBookings from './WeddingCustomerBookings';
import WeddingExpenseLedger from './WeddingExpenseLedger';
import WeddingNotifications from './WeddingNotifications';

export default function WeddingRouter() {
  if (typeof window === 'undefined') return <WeddingDashboard />;
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/wedding/planner')) return <WeddingPlanner />;
  if (path.startsWith('/wedding/provider/calendar')) return <WeddingProviderCalendar />;
  if (path.startsWith('/wedding/provider/bookings')) return <WeddingProviderBookings />;
  if (path.startsWith('/wedding/provider/register')) return <WeddingProviderRegistration />;
  if (path.startsWith('/wedding/provider/dashboard')) return <WeddingProviderDashboard />;
  if (path.startsWith('/wedding/book')) return <WeddingCustomerBooking />;
  if (path.startsWith('/wedding/notifications')) return <WeddingNotifications />;
  if (path.startsWith('/wedding/expenses')) return <WeddingExpenseLedger />;
  if (path.startsWith('/wedding/my-bookings')) return <WeddingCustomerBookings />;
  if (path.startsWith('/wedding/budget')) return <WeddingBudgetPlanner />;
  if (path.startsWith('/wedding/services')) return <WeddingServices />;
  const m = path.match(/\/wedding\/providers\/([^/]+)/);
  if (m) return <WeddingProviderDetail id={decodeURIComponent(m[1])} />;
  if (path.startsWith('/wedding/dashboard')) return <WeddingDashboard />;
  return <WeddingDashboard />;
}
