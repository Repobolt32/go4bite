import { describe, it, expect } from 'vitest';
// @ts-expect-error CommonJS module in electron dir
import { getValidatedServerUrl, isServerReadyStatusCode } from '../../../../electron/config';

describe('HUNT-M13: electron security and server validation', () => {
  describe('getValidatedServerUrl', () => {
    it('returns default development URL when url is not set in dev', () => {
      expect(getValidatedServerUrl(undefined, true)).toBe('http://localhost:3000');
      expect(getValidatedServerUrl('', true)).toBe('http://localhost:3000');
    });

    it('returns default production URL when url is not set in prod', () => {
      expect(getValidatedServerUrl(undefined, false)).toBe('https://goodrest-claude.vercel.app');
      expect(getValidatedServerUrl('', false)).toBe('https://goodrest-claude.vercel.app');
    });

    it('allows verified localhost and 127.0.0.1 URLs', () => {
      expect(getValidatedServerUrl('http://localhost:3000', false)).toBe('http://localhost:3000');
      expect(getValidatedServerUrl('http://127.0.0.1:3000', false)).toBe('http://127.0.0.1:3000');
    });

    it('allows official production domain', () => {
      expect(getValidatedServerUrl('https://goodrest-claude.vercel.app', false)).toBe('https://goodrest-claude.vercel.app');
    });

    it('rejects arbitrary malicious origins and falls back to default', () => {
      expect(getValidatedServerUrl('https://evil-phishing-site.com', false)).toBe('https://goodrest-claude.vercel.app');
      expect(getValidatedServerUrl('http://malicious.com:3000', true)).toBe('http://localhost:3000');
      expect(getValidatedServerUrl('javascript:alert(1)', false)).toBe('https://goodrest-claude.vercel.app');
    });

    it('allows dev LAN and tunnel origins only in dev mode', () => {
      expect(getValidatedServerUrl('http://192.168.29.229:3000', true)).toBe('http://192.168.29.229:3000');
      expect(getValidatedServerUrl('https://goodrest.trycloudflare.com', true)).toBe('https://goodrest.trycloudflare.com');
      // In production, reject LAN and tunnel
      expect(getValidatedServerUrl('http://192.168.29.229:3000', false)).toBe('https://goodrest-claude.vercel.app');
      expect(getValidatedServerUrl('https://goodrest.trycloudflare.com', false)).toBe('https://goodrest-claude.vercel.app');
    });
  });

  describe('isServerReadyStatusCode', () => {
    it('accepts 2xx and 3xx status codes', () => {
      expect(isServerReadyStatusCode(200)).toBe(true);
      expect(isServerReadyStatusCode(204)).toBe(true);
      expect(isServerReadyStatusCode(302)).toBe(true);
      expect(isServerReadyStatusCode(307)).toBe(true);
    });

    it('rejects 4xx client errors and 5xx server errors', () => {
      expect(isServerReadyStatusCode(400)).toBe(false);
      expect(isServerReadyStatusCode(404)).toBe(false);
      expect(isServerReadyStatusCode(500)).toBe(false);
      expect(isServerReadyStatusCode(502)).toBe(false);
      expect(isServerReadyStatusCode(undefined)).toBe(false);
      expect(isServerReadyStatusCode(null)).toBe(false);
    });
  });
});
