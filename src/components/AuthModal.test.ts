import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { AuthModal } from './AuthModal';

const auth = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  sendMagicLink: vi.fn(),
  loginAnonymously: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  isSupabaseConnected: true,
}));

vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));

beforeEach(() => {
  vi.clearAllMocks();
  auth.isSupabaseConnected = true;
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderDialog(mode: 'login' | 'register' | 'forgot' = 'login') {
  const onClose = vi.fn();
  render(React.createElement(LanguageProvider, null, React.createElement(AuthModal, { isOpen: true, mode, onClose })));
  return onClose;
}

describe('AuthModal', () => {
  it('keeps the dialog open and explains email confirmation after signup', async () => {
    auth.register.mockResolvedValue({ success: true, requiresEmailConfirmation: true });
    const onClose = renderDialog('register');
    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Ada Lovelace' } });
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'ada@example.com' } });
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('autocomplete', 'new-password');
    fireEvent.change(password, { target: { value: 'secure-password' } });
    fireEvent.submit(password.closest('form')!);

    expect(await screen.findByText(/confirm your email before signing in/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows server errors instead of closing after failed sign-in', async () => {
    auth.login.mockResolvedValue({ success: false, error: 'Incorrect password.' });
    const onClose = renderDialog();
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'incorrect' } });
    fireEvent.submit(screen.getByLabelText('Password').closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect password.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('requires an email for magic links without requiring a password', async () => {
    auth.sendMagicLink.mockResolvedValue({ success: true });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    expect(auth.sendMagicLink).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    await waitFor(() => expect(auth.sendMagicLink).toHaveBeenCalledWith('ada@example.com'));
    expect(await screen.findByRole('status')).toHaveTextContent(/check your inbox/i);
  });

  it('does not offer an unverified direct password reset', () => {
    renderDialog('forgot');
    expect(screen.getByLabelText('Email Address')).toHaveAttribute('type', 'email');
    expect(screen.queryByLabelText('New Password')).not.toBeInTheDocument();
  });
});
