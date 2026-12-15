import React, { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { LanguageToggle } from './LanguageToggle';
import { 
  Sparkles, 
  LogOut, 
  Database, 
  ChevronDown,
  BarChart3,
  Bell,
  Menu as MenuIcon
} from 'lucide-react';

interface NavbarProps {
  currentView: string;
  setCurrentView: (view: string) => void;
  openUpgradeModal: () => void;
  openSupabaseModal: () => void;
  openAuthModal: (mode: 'login' | 'register') => void;
  openConvertGuestModal?: () => void;
  openNotificationModal?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentView,
  setCurrentView,
  openUpgradeModal,
  openSupabaseModal,
  openAuthModal,
  openConvertGuestModal,
  openNotificationModal,
}) => {
  const { currentUser, isAuthenticated, logout } = useAuth();
  const { unreadNotificationCount } = useData();
  const { t } = useLanguage();
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [navigationWide, setNavigationWide] = useState(false);
  const navigationWideRef = useRef(false);
  const headerInnerRef = useRef<HTMLDivElement>(null);
  const navigationTriggerRef = useRef<HTMLButtonElement>(null);
  const navigationListRef = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const headerInner = headerInnerRef.current;
    const navigationList = navigationListRef.current;
    const navigation = navigationList?.parentElement;
    if (!headerInner || !navigationList || !navigation) return;

    let active = true;
    let lastAvailableWidth = navigation.clientWidth;

    const measureNavigation = (force = false) => {
      if (!active) return;
      const availableWidth = navigation.clientWidth;
      if (!force && !navigationWideRef.current && availableWidth <= lastAvailableWidth) {
        lastAvailableWidth = availableWidth;
        return;
      }

      lastAvailableWidth = availableWidth;
      const wasOpen = navigationList.matches(':popover-open');
      const hadPopover = navigationList.hasAttribute('popover');

      headerInner.classList.add('navbar-measuring');
      navigationList.removeAttribute('popover');
      const fits = navigationList.scrollWidth <= navigation.clientWidth;
      headerInner.classList.remove('navbar-measuring');

      if (hadPopover) navigationList.setAttribute('popover', 'auto');

      navigationWideRef.current = fits;
      setNavigationWide(fits);

      if (wasOpen && !fits) {
        requestAnimationFrame(() => {
          if (active && navigationList.isConnected && navigationList.hasAttribute('popover')) {
            navigationList.showPopover();
          }
        });
      }
    };

    const resizeObserver = new ResizeObserver((entries) => {
      measureNavigation();
    });

    resizeObserver.observe(headerInner);
    resizeObserver.observe(navigation);
    resizeObserver.observe(navigationList);
    measureNavigation(true);
    void document.fonts.ready.then(() => {
      if (active) measureNavigation(true);
    });

    return () => {
      active = false;
      resizeObserver.disconnect();
    };
  }, []);

  const closeNavigationPopover = () => {
    const navigationList = navigationListRef.current;
    if (navigationList?.matches(':popover-open')) {
      navigationList.hidePopover();
      navigationTriggerRef.current?.focus();
    }
  };

  const navigateToView = (view: string) => {
    closeNavigationPopover();
    setCurrentView(view);
  };

  const navigationItemClass = (isCurrent: boolean) =>
    `inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-2 ${
      isCurrent
        ? 'bg-emerald-400/10 text-emerald-300'
        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
    }`;

  const getTierBadge = () => {
    if (!currentUser) return null;
    if (currentUser.is_anonymous) {
      return (
        <span className="text-[10px] font-bold text-slate-400 bg-slate-800/90 border border-slate-700/80 px-2 py-0.5 rounded-full flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" /> GUEST
        </span>
      );
    }
    if (currentUser.tier === 'pro') {
      return (
        <span className="text-[11px] font-semibold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-2 py-0.5 rounded-full flex items-center gap-1">
          <Sparkles className="w-3 h-3 text-amber-400" /> PRO
        </span>
      );
    }
    if (currentUser.tier === 'supporter') {
      return (
        <span className="text-[11px] font-semibold text-emerald-400 bg-emerald-400/10 border border-emerald-400/20 px-2 py-0.5 rounded-full flex items-center gap-1">
          SUPPORTER
        </span>
      );
    }
    return (
      <span className="text-[11px] font-medium text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded-full">
        FREE
      </span>
    );
  };

  return (
    <header className="sticky top-0 z-40 bg-[#090d16]/90 backdrop-blur-md border-b border-slate-800/80">
      <div
        ref={headerInnerRef}
        className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-0 sm:gap-4"
      >
        
        {/* Zone 1: Single Brand Wordmark */}
        <div className="flex shrink-0 items-center gap-3">
          <button
            onClick={() => setCurrentView('landing')}
            className="flex items-center gap-2 group text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-4 rounded-lg"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center text-slate-950 font-bold text-lg shadow-lg shadow-emerald-500/20 group-hover:scale-105 transition-transform">
              T
            </div>
            <span className="navbar-brand-wordmark font-display text-xl font-bold tracking-tight text-white group-hover:text-emerald-400 transition-colors">
              Teiln
            </span>
          </button>
        </div>

        {/* Zone 2: Responsive primary navigation */}
        <nav
          aria-label={t('nav.primary')}
          className="hidden min-w-0 flex-1 items-center justify-center md:flex"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !navigationListRef.current?.matches(':popover-open')) {
              return;
            }
            event.preventDefault();
            navigationListRef.current.hidePopover();
            navigationTriggerRef.current?.focus();
          }}
        >
          <button
            ref={navigationTriggerRef}
            type="button"
            className={`navbar-menu-trigger min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/80 px-3 py-2 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-600 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-2 ${
              navigationWide ? 'hidden' : 'inline-flex'
            }`}
            popoverTarget="primary-navigation-menu"
            popoverTargetAction="toggle"
            aria-controls="primary-navigation-menu"
          >
            <MenuIcon className="h-4 w-4" aria-hidden="true" />
            <span>{t('nav.menu')}</span>
          </button>

          <ul
            ref={navigationListRef}
            id="primary-navigation-menu"
            className={`navbar-menu ${
              navigationWide ? 'navbar-menu-inline' : 'navbar-menu-popover'
            }`}
            popover={navigationWide ? undefined : 'auto'}
          >
            <li>
              <button
                type="button"
                onClick={() => navigateToView('dashboard')}
                className={navigationItemClass(
                  currentView === 'dashboard' || currentView === 'group-details'
                )}
                aria-current={
                  currentView === 'dashboard' || currentView === 'group-details'
                    ? 'page'
                    : undefined
                }
              >
                {t('nav.dashboard')}
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => navigateToView('budget-dashboard')}
                className={navigationItemClass(currentView === 'budget-dashboard')}
                aria-current={currentView === 'budget-dashboard' ? 'page' : undefined}
              >
                <BarChart3 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>{t('budgetDash.title')}</span>
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => navigateToView('landing')}
                className={navigationItemClass(currentView === 'landing')}
                aria-current={currentView === 'landing' ? 'page' : undefined}
              >
                {t('nav.features')}
              </button>
            </li>
          </ul>
        </nav>

        {/* Zone 3: Account and utility actions */}
        <div className="ml-auto flex shrink-0 items-center gap-0 sm:gap-2 md:gap-2.5">
          {/* Language Toggle (EN / DE) */}
          <LanguageToggle />

          <button
            type="button"
            onClick={openUpgradeModal}
            className="hidden min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-400/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 focus-visible:outline-offset-2 md:inline-flex"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>{t('nav.upgrade')}</span>
          </button>

          {/* Browser Push Notifications Bell */}
          {openNotificationModal && (
            <button
              onClick={openNotificationModal}
              className="relative hidden min-h-10 min-w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-800 bg-slate-900/80 text-slate-300 transition-colors hover:border-slate-700 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-2 md:inline-flex"
              title="Push Notifications"
              aria-label="Open push notifications"
            >
              <Bell className="w-4 h-4 text-emerald-400" />
              {unreadNotificationCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-emerald-500 text-slate-950 font-bold text-[10px] flex items-center justify-center font-mono ring-2 ring-[#090d16] animate-pulse">
                  {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={openSupabaseModal}
            className="hidden min-h-10 min-w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-800 bg-slate-900/80 text-slate-300 transition-colors hover:border-slate-700 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-2 md:inline-flex"
            title={t('nav.supabase')}
            aria-label={t('nav.supabase')}
          >
            <Database className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </button>

          {/* Guest Save Progress Upgrade Trigger (Prompt requirement: show "Save your progress" upgrade trigger) */}
          {isAuthenticated && currentUser?.is_anonymous && openConvertGuestModal && (
            <button
              onClick={openConvertGuestModal}
              className="hidden items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/20 to-teal-500/20 px-3 py-1.5 text-xs font-bold text-emerald-300 shadow-md shadow-emerald-500/10 transition-all hover:from-emerald-500/30 hover:to-teal-500/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-2 active:scale-95 md:inline-flex"
              title={t('guest.saveProgress')}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden xs:inline sm:inline">{t('guest.saveProgress')}</span>
            </button>
          )}

          {isAuthenticated && currentUser ? (
            <div className="relative">
              <button
                onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                className={`flex items-center gap-2 p-1.5 pl-2.5 rounded-xl border transition-colors cursor-pointer text-left ${
                  currentUser.is_anonymous
                    ? 'bg-slate-900/60 border-slate-700/60 hover:border-slate-600'
                    : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                }`}
                aria-expanded={userDropdownOpen}
                aria-label="User profile and switcher"
              >
                <div className="hidden sm:flex flex-col text-right">
                  <span className={`text-xs font-semibold truncate max-w-[110px] ${
                    currentUser.is_anonymous ? 'text-slate-400 italic' : 'text-slate-200'
                  }`}>
                    {currentUser.full_name}
                  </span>
                  <div className="mt-0.5">{getTierBadge()}</div>
                </div>

                {/* Grayed-out avatar for anonymous guest users as specified in instructions */}
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-semibold text-xs shrink-0 overflow-hidden ${
                  currentUser.is_anonymous
                    ? 'bg-slate-800/90 border border-slate-700/80 grayscale opacity-60 text-slate-400 shadow-inner'
                    : 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-300'
                }`}>
                  {currentUser.is_anonymous ? (
                    <span title="Anonymous Guest Session">👤</span>
                  ) : currentUser.avatar_url ? (
                    <img
                      src={currentUser.avatar_url}
                      alt={currentUser.full_name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    currentUser.full_name.slice(0, 2).toUpperCase()
                  )}
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {userDropdownOpen && (
                <div 
                  className="absolute right-0 mt-2 w-64 rounded-2xl bg-[#0f1422] border border-slate-800 shadow-2xl p-2 z-50 animate-in fade-in slide-in-from-top-2"
                  onMouseLeave={() => setUserDropdownOpen(false)}
                >
                  {/* Guest Session Upgrade Notice */}
                  {currentUser.is_anonymous && (
                    <div className="p-3 mb-1 rounded-xl bg-gradient-to-br from-amber-500/10 to-emerald-500/10 border border-amber-500/20 text-xs">
                      <div className="flex items-center gap-1.5 font-bold text-amber-300">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        <span>{t('guest.badge')}</span>
                      </div>
                      <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                        {t('guest.banner')}
                      </p>
                      {openConvertGuestModal && (
                        <button
                          onClick={() => {
                            openConvertGuestModal();
                            setUserDropdownOpen(false);
                          }}
                          className="w-full mt-2 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>{t('guest.saveProgress')}</span>
                        </button>
                      )}
                    </div>
                  )}

                  <div className="p-3 border-b border-slate-800/80">
                    <p className={`text-sm font-semibold ${currentUser.is_anonymous ? 'text-slate-300 italic' : 'text-white'}`}>
                      {currentUser.full_name}
                    </p>
                    <p className="text-xs text-slate-400 truncate">{currentUser.email}</p>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-xs text-slate-400">{t('nav.currentPlan')}</span>
                      {getTierBadge()}
                    </div>
                  </div>

                  <div className="p-1 space-y-1">
                    <button
                      onClick={() => {
                        openUpgradeModal();
                        setUserDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-amber-300 hover:bg-amber-500/10 rounded-lg cursor-pointer transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{t('nav.upgradeMembership')}</span>
                    </button>
                    <button
                      onClick={() => {
                        logout();
                        setUserDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-rose-400 hover:bg-rose-500/10 rounded-lg cursor-pointer transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t('nav.signOut')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                onClick={() => openAuthModal('login')}
                className="navbar-sign-in cursor-pointer whitespace-nowrap rounded-lg px-1 py-2 text-xs font-semibold text-slate-300 transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 focus-visible:outline-offset-2 sm:px-3"
              >
                {t('nav.signIn')}
              </button>
              <button
                onClick={() => openAuthModal('register')}
                className="cursor-pointer whitespace-nowrap rounded-xl bg-emerald-400 px-3 py-2 text-xs font-medium text-slate-950 shadow-md shadow-emerald-500/20 transition-all hover:bg-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 focus-visible:outline-offset-2 active:scale-95 sm:px-3.5"
              >
                {t('nav.getStarted')}
              </button>
            </div>
          )}
        </div>

      </div>
    </header>
  );
};
