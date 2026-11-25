/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, Lock, Mail, Sparkles, User, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

type AuthMode = 'login' | 'register' | 'forgot' | 'recovery';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: AuthMode;
  initialMode?: AuthMode;
}

const inputClass = 'w-full min-h-12 rounded-xl border border-slate-600 bg-slate-950/80 py-3 pl-11 pr-4 text-base text-white placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';
const buttonFocus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, mode: propMode, initialMode = 'login' }) => {
  const { login, register, sendMagicLink, loginAnonymously, requestPasswordReset, resetPassword, isSupabaseConnected } = useAuth();
  const { t } = useLanguage();
  const [mode, setMode] = useState<AuthMode>(propMode || initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const pendingRef = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    generation.current += 1;
    if (isOpen) {
      setMode(propMode || initialMode);
      setError(null);
      setNotice(null);
      setPassword('');
      setShowPassword(false);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, propMode, initialMode]);

  useEffect(() => {
    if (isOpen) dialogRef.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [isOpen, mode]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword('');
    setShowPassword(false);
  };

  const perform = async (action: () => Promise<void>) => {
    if (pendingRef.current) return;
    const currentGeneration = generation.current;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      if (generation.current === currentGeneration) {
        setError(err instanceof Error ? err.message : t('auth.unexpectedError'));
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const currentGeneration = generation.current;
    void perform(async () => {
      if (mode === 'forgot') {
        const result = await requestPasswordReset(email);
        if (generation.current !== currentGeneration) return;
        if (result.success) setNotice(t('auth.resetEmailSent'));
        else setError(result.error || t('auth.requestFailed'));
      } else if (mode === 'recovery') {
        const result = await resetPassword(password);
        if (generation.current !== currentGeneration) return;
        if (result.success) {
          setPassword('');
          setNotice(t('auth.resetDone'));
          setMode('login');
        } else setError(result.error || t('auth.requestFailed'));
      } else if (mode === 'login') {
        const result = await login(email, password);
        if (generation.current !== currentGeneration) return;
        if (result.success) onClose();
        else setError(result.error || t('auth.requestFailed'));
      } else {
        const result = await register(email, fullName, password);
        if (generation.current !== currentGeneration) return;
        if (!result.success) setError(result.error || t('auth.requestFailed'));
        else if (result.requiresEmailConfirmation) {
          setPassword('');
          setMode('login');
          setNotice(t('auth.confirmEmail'));
        } else onClose();
      }
    });
  };

  const handleMagicLink = () => {
    if (!emailRef.current?.reportValidity()) return;
    const currentGeneration = generation.current;
    void perform(async () => {
      const result = await sendMagicLink(email.trim());
      if (generation.current !== currentGeneration) return;
      if (result.success) setNotice(t('auth.magicSent'));
      else setError(result.error || t('auth.requestFailed'));
    });
  };

  const handleGuest = () => {
    const currentGeneration = generation.current;
    void perform(async () => {
      await loginAnonymously('Guest Friend');
      if (generation.current === currentGeneration) onClose();
    });
  };

  const title = mode === 'login' ? t('auth.signInTitle')
    : mode === 'register' ? t('auth.registerTitle')
    : mode === 'recovery' ? t('auth.recoveryTitle') : t('auth.resetTitle');
  const description = mode === 'login' ? t('auth.signInDesc')
    : mode === 'register' ? t('auth.registerDesc')
    : mode === 'recovery' ? t('auth.recoveryDesc') : t('auth.resetDesc');
  const submitLabel = mode === 'login' ? t('auth.signInButton')
    : mode === 'register' ? t('auth.createButton')
    : mode === 'recovery' ? t('auth.updatePasswordBtn') : t('auth.sendResetLink');

  return (
    <dialog
      ref={dialogRef}
      onCancel={onClose}
      aria-labelledby="auth-modal-title"
      aria-describedby="auth-modal-description"
      className="auth-dialog fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[1.75rem] border border-slate-700 bg-[#0e1320] p-0 text-slate-100 shadow-2xl"
    >
      <div className="relative overflow-hidden px-6 pb-7 pt-7 sm:px-8 sm:pb-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-28 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="relative mb-7 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400 font-display text-lg font-bold text-slate-950">T</span>
            <span className="font-display text-lg font-bold tracking-tight text-white">Teiln</span>
          </div>
          <button type="button" onClick={onClose} aria-label={t('auth.close')} className={`flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-800 hover:text-white ${buttonFocus}`}>
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {mode !== 'forgot' && mode !== 'recovery' ? (
          <div className="mb-7 grid grid-cols-2 gap-1 rounded-xl border border-slate-700 bg-slate-950/70 p-1">
            <button type="button" aria-pressed={mode === 'login'} disabled={pending} onClick={() => switchMode('login')} className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors ${buttonFocus} ${mode === 'login' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`}>{t('nav.signIn')}</button>
            <button type="button" aria-pressed={mode === 'register'} disabled={pending} onClick={() => switchMode('register')} className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors ${buttonFocus} ${mode === 'register' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`}>{t('auth.signUp')}</button>
          </div>
        ) : mode === 'forgot' ? (
          <button type="button" onClick={() => switchMode('login')} disabled={pending} className={`mb-5 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-emerald-300 hover:text-emerald-200 ${buttonFocus}`}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />{t('auth.backToSignIn')}
          </button>
        ) : null}

        <h1 id="auth-modal-title" className="font-display text-3xl font-bold tracking-tight text-white">{title}</h1>
        <p id="auth-modal-description" className="mt-2 text-sm leading-6 text-slate-400">{description}</p>

        {!isSupabaseConnected && mode !== 'recovery' && (
          <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-5 text-amber-100">{t('auth.localNotice')}</p>
        )}
        <div role="alert" aria-atomic="true">{error && <p className="mt-4 rounded-xl border border-rose-400/40 bg-rose-950/40 px-4 py-3 text-sm leading-5 text-rose-200">{error}</p>}</div>
        <div role="status" aria-atomic="true">{notice && <p className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-400/30 bg-emerald-950/40 px-4 py-3 text-sm leading-5 text-emerald-100"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{notice}</p>}</div>

        <form onSubmit={handleSubmit} method="post" className="mt-6 space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="mb-1.5 block text-sm font-semibold text-slate-200">{t('auth.fullName')}</label>
              <div className="relative"><User aria-hidden="true" className="pointer-events-none absolute left-4 top-4 h-4 w-4 text-slate-400" />
                <input id="auth-name" name="name" autoComplete="name" type="text" required value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder={t('auth.namePlaceholder')} className={inputClass} />
              </div>
            </div>
          )}
          {mode !== 'recovery' && (
            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-sm font-semibold text-slate-200">{t('auth.email')}</label>
              <div className="relative"><Mail aria-hidden="true" className="pointer-events-none absolute left-4 top-4 h-4 w-4 text-slate-400" />
                <input ref={emailRef} id="auth-email" name="email" type="email" autoComplete={mode === 'forgot' ? 'email' : 'username'} spellCheck={false} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" className={inputClass} />
              </div>
            </div>
          )}
          {mode !== 'forgot' && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="auth-password" className="text-sm font-semibold text-slate-200">{mode === 'recovery' ? t('auth.newPassword') : t('auth.password')}</label>
                {mode === 'login' && <button type="button" disabled={pending} onClick={() => switchMode('forgot')} className={`text-sm font-semibold text-emerald-300 hover:text-emerald-200 ${buttonFocus}`}>{t('auth.forgotPassword')}</button>}
              </div>
              <div className="relative"><Lock aria-hidden="true" className="pointer-events-none absolute left-4 top-4 h-4 w-4 text-slate-400" />
                <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'login' ? undefined : 6} required value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby={mode === 'login' ? undefined : 'auth-password-help'} className={`${inputClass} pr-14`} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')} aria-pressed={showPassword} className={`absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:text-white ${buttonFocus}`}>{showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}</button>
              </div>
              {mode !== 'login' && <p id="auth-password-help" className="mt-2 text-xs leading-5 text-slate-400">{t('auth.passwordHint')}</p>}
            </div>
          )}
          <button type="submit" disabled={pending} className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 text-sm font-bold text-slate-950 transition-colors hover:bg-emerald-300 disabled:cursor-wait disabled:opacity-60 ${buttonFocus}`}>
            {pending ? t('auth.working') : submitLabel}<ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        {(mode === 'login' || mode === 'register') && (
          <div className="mt-6 border-t border-slate-700 pt-5">
            {isSupabaseConnected && <button type="button" disabled={pending} onClick={handleMagicLink} className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-600 bg-slate-900 px-4 text-sm font-semibold text-slate-100 hover:border-emerald-400/60 hover:bg-slate-800 disabled:opacity-60 ${buttonFocus}`}><Sparkles className="h-4 w-4 text-emerald-300" aria-hidden="true" />{t('auth.magicButton')}</button>}
            <button type="button" disabled={pending} onClick={handleGuest} className={`mt-2 min-h-12 w-full rounded-xl px-4 text-sm font-semibold text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-60 ${buttonFocus}`}>{t('auth.guestButton')}</button>
            <p className="text-center text-xs leading-5 text-slate-400">{t('auth.guestHint')}</p>
          </div>
        )}
      </div>
    </dialog>
  );
};
