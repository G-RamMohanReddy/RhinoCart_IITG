// @vitest-environment jsdom
import React from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
const f = vi.hoisted(() => ({ auth: { currentUser: null }, listener: null, profile: null, profileError: null, unprofile: vi.fn(), unauth: vi.fn(), login: vi.fn(), register: vi.fn(), verify: vi.fn(), reset: vi.fn(), persistence: vi.fn(), logout: vi.fn() }));
vi.mock('firebase/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase/auth', () => ({
  getAuth: () => f.auth, browserLocalPersistence: 'local', browserSessionPersistence: 'session',
  onAuthStateChanged: (_, listener) => { f.listener = listener; listener(f.auth.currentUser); return f.unauth; },
  signInWithEmailAndPassword: (...args) => f.login(...args), createUserWithEmailAndPassword: (...args) => f.register(...args),
  sendEmailVerification: (...args) => f.verify(...args), sendPasswordResetEmail: (...args) => f.reset(...args),
  setPersistence: (...args) => f.persistence(...args), signOut: (...args) => f.logout(...args),
}));
vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(), collection: vi.fn(), addDoc: vi.fn(), serverTimestamp: vi.fn(), query: vi.fn(),
  doc: vi.fn(), updateDoc: vi.fn(), where: vi.fn(), deleteDoc: vi.fn(), orderBy: vi.fn(), getDoc: vi.fn(), setDoc: vi.fn(),
  onSnapshot: (_, success, error) => { f.profile = success; f.profileError = error; return f.unprofile; },
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(), ref: vi.fn(), uploadBytesResumable: vi.fn(), getDownloadURL: vi.fn() }));
import App from './App.jsx';
beforeEach(() => { vi.clearAllMocks(); f.auth.currentUser = null; f.profile = null; f.persistence.mockResolvedValue(); f.reset.mockResolvedValue(); f.login.mockResolvedValue({}); });
afterEach(cleanup);
const login = () => {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Owner@Example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Example-123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Login', exact: true }));
};
describe('RhinoCart authentication recovery', () => {
  it('blocks registration until terms are accepted and validates new passwords', () => {
    render(<App />); fireEvent.click(screen.getByText("Don't have an account? Register here"));
    expect(screen.getByRole('button', { name: 'Register', exact: true }).disabled).toBe(true);
    expect(screen.getByLabelText('New password').minLength).toBe(6);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Register', exact: true }).disabled).toBe(false);
  });
  it('recovers a created account when sending its verification email fails', async () => {
    const u = { uid: 'new', email: 'new@example.com', emailVerified: false };
    f.register.mockImplementation(async () => { f.auth.currentUser = u; f.listener(u); return { user: u }; });
    f.verify.mockRejectedValueOnce(new Error('offline')); render(<App />);
    fireEvent.click(screen.getByText("Don't have an account? Register here"));
    fireEvent.change(screen.getByLabelText('Registration email'), { target: { value: 'New@Example.com' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'Example-123' } });
    fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(screen.getByRole('button', { name: 'Register', exact: true }));
    expect((await screen.findByRole('alert')).textContent).toContain('account was created');
    expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeTruthy();
    expect(f.register).toHaveBeenCalledWith(f.auth, 'new@example.com', 'Example-123');
  });
  it('handles known-account password reset and return to login', async () => {
    render(<App />); fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText('Reset email'), { target: { value: 'reset@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await screen.findByRole('status'); fireEvent.click(screen.getByRole('button', { name: 'Back to login' }));
    expect(screen.getByRole('button', { name: 'Login', exact: true })).toBeTruthy(); expect(screen.queryByRole('status')).toBeNull();
  });
  it('keeps reset failures actionable instead of claiming email delivery', async () => {
    f.reset.mockRejectedValueOnce({ code: 'auth/too-many-requests' }); render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText('Reset email'), { target: { value: 'reset@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Too many attempts'); expect(screen.queryByRole('status')).toBeNull();
  });
  it('retains the verification gate until Firebase confirms verification', async () => {
    const u = { uid: 'new', emailVerified: false, reload: vi.fn().mockResolvedValue(), getIdToken: vi.fn() }; f.auth.currentUser = u;
    render(<App />); fireEvent.click(screen.getByRole('button', { name: 'I have verified my email' }));
    expect((await screen.findByRole('status')).textContent).toContain('Not verified yet'); expect(u.getIdToken).not.toHaveBeenCalled();
  });
  it('removes old profile listeners and ignores late callbacks after sign-out', async () => {
    f.auth.currentUser = { uid: 'verified', emailVerified: true }; render(<App />); const stale = f.profile;
    await act(async () => f.listener(null));
    await act(async () => stale({ exists: () => true, data: () => ({ profileComplete: true }) }));
    expect(f.unprofile).toHaveBeenCalled(); expect(screen.getByRole('button', { name: 'Login', exact: true })).toBeTruthy();
  });
  it('normalises email and establishes persistent login without a sign-out race', async () => {
    render(<App />); login();
    await waitFor(() => expect(f.login).toHaveBeenCalledWith(f.auth, 'owner@example.com', 'Example-123'));
    expect(f.persistence).toHaveBeenCalledWith(f.auth, 'local'); expect(f.logout).not.toHaveBeenCalled();
  });
  it('shows actionable incorrect-password feedback', async () => {
    f.login.mockRejectedValue({ code: 'auth/invalid-credential' }); render(<App />); login();
    expect((await screen.findByRole('alert')).textContent).toContain('reset your password');
  });
  it('reports a network failure and permits retry', async () => {
    f.login.mockRejectedValueOnce({ code: 'auth/network-request-failed' }); render(<App />); login();
    expect((await screen.findByRole('alert')).textContent).toContain('internet');
    fireEvent.click(screen.getByRole('button', { name: 'Login', exact: true }));
    await waitFor(() => expect(f.login).toHaveBeenCalledTimes(2));
  });
  it('prefills password recovery and uses generic success for unknown accounts', async () => {
    f.reset.mockRejectedValue({ code: 'auth/user-not-found' }); render(<App />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Owner@Example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByLabelText('Reset email').value).toBe('Owner@Example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(f.reset).toHaveBeenCalledWith(f.auth, 'owner@example.com'));
    expect((await screen.findByRole('status')).textContent).toContain('If an account exists');
  });
  it('retains unverified sessions and lets users resend, with a cooldown', async () => {
    f.auth.currentUser = { uid: 'unverified', email: 'test@example.com', emailVerified: false };
    render(<App />); expect(screen.getByText('Verify your email')).toBeTruthy(); expect(f.profile).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('one minute'));
    expect(f.verify).toHaveBeenCalledTimes(1); expect(f.logout).not.toHaveBeenCalled();
  });
  it('reloads verification and refreshes the token before loading the profile', async () => {
    const u = { uid: 'verified', email: 'test@example.com', emailVerified: false, reload: vi.fn(), getIdToken: vi.fn().mockResolvedValue('token') };
    u.reload.mockImplementation(async () => { u.emailVerified = true; }); f.auth.currentUser = u; render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'I have verified my email' }));
    await waitFor(() => expect(u.getIdToken).toHaveBeenCalledWith(true));
    await act(async () => f.profile({ exists: () => false }));
    expect(screen.getByText('Complete Your Profile')).toBeTruthy();
  });
  it('shows profile permission failures without fabricating a new profile', async () => {
    f.auth.currentUser = { uid: 'verified', emailVerified: true }; render(<App />);
    await act(async () => f.profileError({ code: 'permission-denied' }));
    expect(screen.getByRole('button', { name: 'Retry loading profile' })).toBeTruthy();
    expect(screen.queryByText('Complete Your Profile')).toBeNull();
  });
  it('unsubscribes profile and authentication listeners on unmount', () => {
    f.auth.currentUser = { uid: 'verified', emailVerified: true }; const view = render(<App />); view.unmount();
    expect(f.unprofile).toHaveBeenCalled(); expect(f.unauth).toHaveBeenCalled();
  });
  it('falls back to session persistence when local persistence is unavailable', async () => {
    f.persistence.mockRejectedValueOnce(new Error('local storage blocked')).mockResolvedValue(); render(<App />); login();
    await waitFor(() => expect(f.persistence).toHaveBeenCalledWith(f.auth, 'session'));
    expect(f.login).toHaveBeenCalledTimes(1);
  });
});
