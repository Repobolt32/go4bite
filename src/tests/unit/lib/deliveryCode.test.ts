import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  DELIVERY_CODE_LENGTH,
  LEGACY_DELIVERY_CODE_LENGTH,
  generateDeliveryCode,
  hashDeliveryCode,
  buildDeliveryCode,
  decryptDeliveryCode,
  isDeliveryCodeFormat,
  isStoredDeliveryCodeFormat,
} from '@/lib/deliveryCode';
import { sealSecret } from '@/lib/sealedSecret';

const ORDER_A = '11111111-1111-4111-8111-111111111111';
const ORDER_B = '22222222-2222-4222-8222-222222222222';

describe('deliveryCode', () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    process.env.DELIVERY_CODE_SECRET = 'delivery-secret-fixture-32-chars!!';
    process.env.PICKUP_OTP_SECRET = 'pickup-secret-fixture-32-chars!!!!';
    process.env.JWT_SECRET = 'jwt-secret-fixture-32-chars!!!!!!!';
  });

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it('generates zero-padded 4-digit codes and only draws from 0..9999', () => {
    expect(DELIVERY_CODE_LENGTH).toBe(4);

    for (let i = 0; i < 10_000; i += 7) {
      expect(generateDeliveryCode(() => i)).toBe(String(i).padStart(4, '0'));
    }
    expect(generateDeliveryCode(() => 0)).toBe('0000');
    expect(generateDeliveryCode(() => 42)).toBe('0042');
    expect(generateDeliveryCode(() => 9_999)).toBe('9999');

    const draw = (min: number, max: number): number => {
      expect([min, max]).toEqual([0, 10_000]);
      return 1;
    };
    expect(generateDeliveryCode(draw)).toBe('0001');

    for (let i = 0; i < 200; i += 1) {
      expect(generateDeliveryCode()).toMatch(/^\d{4}$/);
    }
  });

  it('hashes deterministically in lowercase hex and binds to orderId and trimmed code', () => {
    const h1 = hashDeliveryCode('0420', ORDER_A);
    const h2 = hashDeliveryCode(' 0420 ', ORDER_A);
    const hOtherCode = hashDeliveryCode('0421', ORDER_A);
    const hOtherOrder = hashDeliveryCode('0420', ORDER_B);

    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hOtherCode);
    expect(h1).not.toBe(hOtherOrder);
  });

  it('falls back through DELIVERY_CODE_SECRET -> PICKUP_OTP_SECRET -> JWT_SECRET and throws when all unset', () => {
    const hDelivery = hashDeliveryCode('1234', ORDER_A);

    delete process.env.DELIVERY_CODE_SECRET;
    const hPickup = hashDeliveryCode('1234', ORDER_A);
    expect(hPickup).not.toBe(hDelivery);

    delete process.env.PICKUP_OTP_SECRET;
    const hJwt = hashDeliveryCode('1234', ORDER_A);
    expect(hJwt).not.toBe(hPickup);

    delete process.env.JWT_SECRET;
    expect(() => hashDeliveryCode('1234', ORDER_A)).toThrow(/secret|configured/i);
    expect(() => buildDeliveryCode(ORDER_A)).toThrow(/secret|configured/i);
  });

  it('buildDeliveryCode and decryptDeliveryCode round-trip and return null on wrong purpose, tamper, or garbage', () => {
    const built = buildDeliveryCode(ORDER_A);
    expect(built.code).toMatch(/^\d{4}$/);
    expect(built.hash).toBe(hashDeliveryCode(built.code, ORDER_A));
    expect(decryptDeliveryCode(built.encrypted)).toBe(built.code);

    const wrongPurpose = sealSecret(built.code, 'pickup-otp-enc', process.env.DELIVERY_CODE_SECRET!);
    expect(decryptDeliveryCode(wrongPurpose)).toBeNull();
    expect(decryptDeliveryCode(`${built.encrypted}tamper`)).toBeNull();
    expect(decryptDeliveryCode('garbage')).toBeNull();
    expect(decryptDeliveryCode(null)).toBeNull();

    // Missing secret never throws to the tracker
    delete process.env.DELIVERY_CODE_SECRET;
    delete process.env.PICKUP_OTP_SECRET;
    delete process.env.JWT_SECRET;
    expect(decryptDeliveryCode(built.encrypted)).toBeNull();
  });

  it('decrypts a 6-digit legacy code so in-flight orders keep showing it after deploy', () => {
    expect(LEGACY_DELIVERY_CODE_LENGTH).toBe(6);
    const legacy = sealSecret('654321', 'delivery-code', process.env.DELIVERY_CODE_SECRET!);
    expect(decryptDeliveryCode(legacy)).toBe('654321');
  });

  it('isDeliveryCodeFormat accepts only trimmed 4-digit strings', () => {
    expect(isDeliveryCodeFormat('0042')).toBe(true);
    expect(isDeliveryCodeFormat('9999')).toBe(true);
    expect(isDeliveryCodeFormat(' 0042 ')).toBe(false);
    expect(isDeliveryCodeFormat('042')).toBe(false);
    expect(isDeliveryCodeFormat('00042')).toBe(false);
    expect(isDeliveryCodeFormat('123456')).toBe(false);
    expect(isDeliveryCodeFormat('12a4')).toBe(false);
    expect(isDeliveryCodeFormat(null)).toBe(false);
    expect(isDeliveryCodeFormat(42)).toBe(false);
  });

  it('isStoredDeliveryCodeFormat accepts 4-digit codes plus 6-digit legacy codes', () => {
    expect(isStoredDeliveryCodeFormat('0042')).toBe(true);
    expect(isStoredDeliveryCodeFormat('654321')).toBe(true);
    expect(isStoredDeliveryCodeFormat('042')).toBe(false);
    expect(isStoredDeliveryCodeFormat('00042')).toBe(false);
    expect(isStoredDeliveryCodeFormat('1234567')).toBe(false);
    expect(isStoredDeliveryCodeFormat('12345a')).toBe(false);
    expect(isStoredDeliveryCodeFormat(null)).toBe(false);
    expect(isStoredDeliveryCodeFormat(654321)).toBe(false);
  });
});
