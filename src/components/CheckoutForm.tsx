"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useCart } from '@/hooks/useCart';
import { createOrder, generateRazorpayOrder, verifyPaymentSignature } from '@/app/actions/orderActions';
import { getActiveOffers } from '@/app/actions/offerActions';
import { applyOffers, type ActiveOffer, type OfferResult } from '@/lib/offers';
import { motion, AnimatePresence } from 'framer-motion';
import { Phone, User, MapPin, CreditCard, Loader2, Navigation, ShoppingBag, Tag, Percent, Truck, RefreshCw } from 'lucide-react';
import Script from 'next/script';
import { RazorpayPaymentCallback, RazorpayOptions, RazorpayErrorResponse } from '@/types/payment';
import { calculateDeliveryFee } from '@/lib/pricing';
import { restaurant } from '../../config/restaurant';

const RAZORPAY_KEY_ID = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
const ONLINE_PAY_ENABLED = Boolean(RAZORPAY_KEY_ID);

type LocationStatusType = 'success' | 'warning' | 'error' | 'info' | 'loading';

interface LocationStatus {
  type: LocationStatusType;
  message: string;
}

function locationStatusClasses(type: LocationStatusType): string {
  switch (type) {
    case 'success':
      return 'text-green-600';
    default:
      return 'text-amber-600';
  }
}

declare global {
  interface Window {
    Razorpay: new (options: RazorpayOptions) => {
      on: (event: string, callback: (res: RazorpayErrorResponse) => void) => void;
      open: () => void;
    };
  }
}

interface GoogleMapInstance {
  setCenter: (latLng: { lat: number; lng: number }) => void;
}

interface GoogleMarkerInstance {
  setPosition: (latLng: { lat: number; lng: number }) => void;
  addListener: (event: string, cb: () => void) => void;
  getPosition: () => { lat: () => number; lng: () => number } | null;
  setMap: (map: GoogleMapInstance | null) => void;
}

export default function CheckoutForm({ onOffersApplied }: { onOffersApplied?: (result: OfferResult) => void }) {
  const router = useRouter();
  const { items, totalPrice, clearCart, mounted } = useCart();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSubmittingRef = useRef(false);
  // Tracks an opened Razorpay popup with no terminal callback yet, so a
  // return-from-background can recover instead of sticking on the overlay.
  const awaitingPopupRef = useRef(false);
  // Set when a visibilitychange fires while NO popup callback is pending
  // (e.g. backgrounded during server-side payment init). The next popup
  // open then resets immediately instead of stranding the overlay.
  const interruptedRef = useRef(false);

  const resetToRetryable = (reason: string) => {
    console.warn(`[CheckoutForm] ${reason}; resetting to a retryable state.`);
    awaitingPopupRef.current = false;
    interruptedRef.current = false;
    isSubmittingRef.current = false;
    setLoading(false);
    setError('Payment was interrupted (no response from the payment window). No amount was charged — please try again.');
  };

  useEffect(() => {
    const onVisible = () => {
      // NOTE: intentionally not gated on document.visibilityState — in
      // headless/backgrounded contexts the state string is unreliable, and
      // any visibilitychange while payment is in flight means the payment
      // window is no longer driving the UI. Duplicate submits stay safe
      // via the dismissed-popup order-reuse ref.
      if (awaitingPopupRef.current) {
        resetToRetryable('Returned with a payment popup pending and no callback');
      } else {
        interruptedRef.current = true;
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  // Stale-bundle guard (OpenBug 7.4): compares the bundled build ID with
  // the server's /api/version. Fail-open on any fetch problem so checkout
  // never blocks when versioning is unavailable.
  const isBundleStale = async (): Promise<boolean> => {
    try {
      const own = process.env.NEXT_PUBLIC_APP_BUILD_ID ?? 'unversioned';
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      try {
        const res = await fetch('/api/version', { signal: ctrl.signal });
        if (!res.ok) return false;
        const data = (await res.json()) as { buildId?: string };
        return !!data.buildId && !!own && data.buildId !== own;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return false;
    }
  };

  const staleBundleMessage = () =>
    `A newer version of ${restaurant.name} is available. Please refresh the page to update, then place your order again.`;
  // Dismiss-retry reuse: after a Razorpay popup dismiss, the next submit
  // with an unchanged cart reuses the already-created order row instead of
  // orphaning it (OpenBug 3.3). Server reuses the Razorpay order per row.
  const pendingOrderRef = useRef<{ orderId: string; cartKey: string } | null>(null);
  const isTestMode = typeof window !== 'undefined' && (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.startsWith('rzp_test_') || false);

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    address: '',
    paymentMethod: 'cod' as const,
    lat: null as number | null,
    lng: null as number | null,
  });
  const [locationStatus, setLocationStatus] = useState<LocationStatus>({ type: 'info', message: '' });
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [showMap, setShowMap] = useState(false);
  // Map preview center shown for a MANUAL pin drop when no verified coords
  // exist (e.g. geolocation denied). Never treated as a delivery location:
  // formData.lat/lng stay null so submit remains disabled until the user
  // drags the pin.
  const [mapPreview, setMapPreview] = useState<{ lat: number; lng: number } | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  // True only when the pin reflects a user-verified delivery spot (GPS fix or
  // manual drag). Fallback coords (e.g. restaurant center shown so the map is
  // usable) must never be submitted as the delivery location.
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [isMapScriptLoaded, setIsMapScriptLoaded] = useState(
    typeof window !== 'undefined' &&
    typeof (window as unknown as { google?: { maps?: unknown } }).google !== 'undefined' &&
    typeof (window as unknown as { google?: { maps?: unknown } }).google?.maps !== 'undefined'
  );
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [activeOffers, setActiveOffers] = useState<ActiveOffer[]>([]);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<GoogleMapInstance | null>(null);
  const markerInstanceRef = useRef<GoogleMarkerInstance | null>(null);
  const [offersLoading, setOffersLoading] = useState(false);
  const [isRazorpayReady, setIsRazorpayReady] = useState(
    typeof window !== 'undefined' && typeof window.Razorpay !== 'undefined'
  );

  const fetchOffers = useCallback(async () => {
    setOffersLoading(true);
    try {
      const res = await getActiveOffers();
      if (res.success && res.data) {
        setActiveOffers(res.data.map((o: Record<string, unknown>) => ({
          id: o.id as string,
          type: o.type as 'discount_percent' | 'free_delivery',
          config: o.config as ActiveOffer['config'],
        })));
      }
    } finally {
      setOffersLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOffers();
    if (typeof window !== 'undefined') {
      const savedPhone = localStorage.getItem('customer_phone');
      if (savedPhone) {
        setFormData(prev => ({ ...prev, phone: savedPhone }));
      }
    }
  }, [fetchOffers]);

  const offerResult = useMemo(() => applyOffers(totalPrice, deliveryFee, activeOffers), [totalPrice, deliveryFee, activeOffers]);

  useEffect(() => {
    onOffersApplied?.(offerResult);
  }, [offerResult, onOffersApplied]);

  useEffect(() => {
    if (!showMap || !mapRef.current) return;

    const center = (formData.lat && formData.lng)
      ? { lat: formData.lat, lng: formData.lng }
      : mapPreview;
    if (!center) return;

    const google = (window as unknown as { google?: { maps: { Map: new (el: HTMLElement, opt: Record<string, unknown>) => GoogleMapInstance; Marker: new (opt: Record<string, unknown>) => GoogleMarkerInstance } } }).google;
    if (!google || !google.maps) {
      console.warn('Google Maps API not loaded yet.');
      return;
    }

    const latLng = { lat: center.lat, lng: center.lng };

    if (!mapInstanceRef.current) {
      const map = new google.maps.Map(mapRef.current, {
        center: latLng,
        zoom: 16,
        disableDefaultUI: true,
        zoomControl: true,
      });
      mapInstanceRef.current = map;

      const marker = new google.maps.Marker({
        position: latLng,
        map: map,
        draggable: true,
        title: 'Drag me to adjust your exact location!',
      });
      markerInstanceRef.current = marker;

      marker.addListener('dragend', async () => {
        const newPos = marker.getPosition();
        if (newPos) {
          const newLat = newPos.lat();
          const newLng = newPos.lng();
          console.log(`[GoogleMap] Marker dragged to lat=${newLat}, lng=${newLng}`);

          setFormData(prev => ({ ...prev, lat: newLat, lng: newLng }));
          setLocationStatus({ type: 'loading', message: 'Calculating delivery fee for adjusted pin…' });

          try {
            const { getAppSettings } = await import('@/app/actions/settingsActions');
            const { getGoogleMapsRouteData } = await import('@/app/actions/distanceActions');
            const { getRestoCoordinates } = await import('@/lib/validation');

            const settingsRes = await getAppSettings();
            const settings = settingsRes.data;

            const { lat: restoLat, lng: restoLng } = getRestoCoordinates();
            const routeData = await getGoogleMapsRouteData(restoLat, restoLng, newLat, newLng);
            const distance = routeData?.distanceKm ?? null;
            const maxRadius = settings?.max_delivery_radius || 10;

            if (distance === null) {
              setDeliveryFee(0);
              setLocationStatus({ type: 'warning', message: 'Location detected. Delivery fee will be confirmed at checkout.' });
              setLocationConfirmed(true);
              return;
            }

            if (distance > maxRadius) {
              setLocationStatus({ type: 'error', message: `Sorry, we don't deliver in this area. (Distance: ${distance.toFixed(1)}km, Max: ${maxRadius}km)` });
              setFormData(prev => ({ ...prev, lat: null, lng: null }));
              setLocationConfirmed(false);
              setDeliveryFee(0);
              return;
            }

            const fee = calculateDeliveryFee(distance);
            setDeliveryFee(fee);
            setLocationStatus({ type: 'success', message: 'Location Verified & Fee Updated' });
            setLocationConfirmed(true);
          } catch (err) {
            console.error('[GoogleMap] dragend error:', err);
            const msg = err instanceof Error ? err.message : 'Unknown error';
            setLocationStatus({ type: 'error', message: `Configuration Error: ${msg}` });
          }
        }
      });
    } else {
      mapInstanceRef.current?.setCenter(latLng);
      markerInstanceRef.current?.setPosition(latLng);
    }

    return () => {
      if (markerInstanceRef.current) {
        markerInstanceRef.current.setMap(null);
        markerInstanceRef.current = null;
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current = null;
      }
    };
  }, [showMap, formData.lat, formData.lng, mapPreview, isMapScriptLoaded]);


  const detectLocation = async () => {
    if (isLocating) return;
    setIsLocating(true);
    setLocationStatus({ type: 'loading', message: 'Detecting...' });

    try {
      // Fetch Settings
      const { getAppSettings } = await import('@/app/actions/settingsActions');
      const { getGoogleMapsRouteData } = await import('@/app/actions/distanceActions');
      const { getRestoCoordinates } = await import('@/lib/validation');

      const settingsRes = await getAppSettings();
      const settings = settingsRes.data;

      if (typeof navigator !== 'undefined' && typeof navigator.geolocation?.getCurrentPosition === 'function') {
        const tryGeolocation = (highAccuracy: boolean) => {
          navigator.geolocation.getCurrentPosition(
            async (position) => {
              try {
                const userLat = position.coords.latitude;
                const userLng = position.coords.longitude;

                // 1. Check if delivery is enabled
                if (settings && !settings.delivery_enabled) {
                  setLocationStatus({ type: 'error', message: 'Currently online delivery is off.' });
                  setFormData(prev => ({ ...prev, lat: null, lng: null }));
                  setDeliveryFee(0);
                  setIsLocating(false);
                  return;
                }

                // 2. Check Radius via Google Maps road distance
                const { lat: restoLat, lng: restoLng } = getRestoCoordinates();
                const routeData = await getGoogleMapsRouteData(restoLat, restoLng, userLat, userLng);
                const distance = routeData?.distanceKm ?? null;
                const maxRadius = settings?.max_delivery_radius || 10;

                if (distance === null) {
                  // Route check unavailable (no API key, or client-side call cannot
                  // reach the server-side key). Accept the detected location with a
                  // soft warning so the customer is never blocked from ordering.
                  setFormData((prev) => ({
                    ...prev,
                    lat: userLat,
                    lng: userLng,
                  }));
                  setDeliveryFee(0);
                  setLocationStatus({ type: 'warning', message: 'Location detected. Delivery fee will be confirmed at checkout.' });
                  setLocationConfirmed(true);
                  setShowMap(true);
                  setIsLocating(false);
                  return;
                }

                if (distance > maxRadius) {
                  setLocationStatus({ type: 'error', message: `Sorry, we don't deliver in this area. (Distance: ${distance.toFixed(1)}km, Max: ${maxRadius}km)` });
                  setFormData(prev => ({ ...prev, lat: null, lng: null }));
                  setDeliveryFee(0);
                  setIsLocating(false);
                  return;
                }

                const fee = calculateDeliveryFee(distance);
                setDeliveryFee(fee);

                setFormData((prev) => ({
                  ...prev,
                  lat: userLat,
                  lng: userLng,
                }));
                setLocationConfirmed(true);
                setLocationStatus({ type: 'success', message: 'Location Verified (In Range)' });
                setShowMap(true);
                setIsLocating(false);
              } catch (innerErr) {
                console.error('[CheckoutForm] tryGeolocation inner error:', innerErr);
                const msg = innerErr instanceof Error ? innerErr.message : 'Unknown error';
                setLocationStatus({ type: 'error', message: `Configuration Error: ${msg}` });
                setIsLocating(false);
              }
            },
            (error) => {
              console.warn('[CheckoutForm] Geolocation error:', error);
              if (highAccuracy) {
                // Automatically retry in low-accuracy mode (e.g. IP/Wi-Fi database lookup), which is faster and doesn't require hardware GPS
                setLocationStatus({ type: 'loading', message: 'Detecting (IP fallback)...' });
                tryGeolocation(false);
              } else {
                try {
                  const { lat: restoLat, lng: restoLng } = getRestoCoordinates();
                  // Denied fix: NEVER adopt coords the user did not provide.
                  // Offer the restaurant area as a map preview for a manual
                  // pin drop; submit stays disabled until the pin is dragged.
                  setFormData(prev => ({ ...prev, lat: null, lng: null }));
                  setMapPreview({ lat: restoLat, lng: restoLng });
                  setDeliveryFee(0);
                  setLocationStatus({ type: 'warning', message: 'Geolocation failed. Please manually drag the map pin to your delivery address.' });
                  setShowMap(true);
                  setIsLocating(false);
                } catch (innerErr) {
                  console.error('[CheckoutForm] tryGeolocation fallback error:', innerErr);
                  const msg = innerErr instanceof Error ? innerErr.message : 'Unknown error';
                  setLocationStatus({ type: 'error', message: `Configuration Error: ${msg}` });
                  setIsLocating(false);
                }
              }
            },

            { enableHighAccuracy: highAccuracy, timeout: 3500, maximumAge: 0 }
          );
        };

        tryGeolocation(true);
      } else {
        // Geolocation unsupported: dead-end error replaced with a manual
        // map-pin fallback centered on the restaurant area.
        try {
          const { lat: restoLat, lng: restoLng } = getRestoCoordinates();
          setMapPreview({ lat: restoLat, lng: restoLng });
        } catch {
          // Preview unavailable; the empty container still invites an address.
        }
        setFormData(prev => ({ ...prev, lat: null, lng: null }));
        setLocationStatus({ type: 'warning', message: 'Geolocation is not supported by your browser. Please drag the map pin to your delivery address.' });
        setShowMap(true);
        setIsLocating(false);
      }
    } catch (err) {
      console.error('[CheckoutForm] detectLocation top-level error:', err);
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setLocationStatus({ type: 'error', message: `Configuration Error: ${msg}` });
      setIsLocating(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) {
      console.log('[CheckoutForm] handleSubmit BLOCKED: already submitting (ref guard)');
      return;
    }
    // Claim the guard synchronously (see handleCOD): setting it only after
    // `await isBundleStale()` lets a rapid second submit through the check.
    isSubmittingRef.current = true;
    if (items.length === 0) {
      console.log('[CheckoutForm] handleSubmit BLOCKED: items empty');
      isSubmittingRef.current = false;
      return;
    }
    if (await isBundleStale()) {
      console.log('[CheckoutForm] handleSubmit BLOCKED: stale bundle');
      setError(staleBundleMessage());
      isSubmittingRef.current = false;
      return;
    }

    console.log('[CheckoutForm] handleSubmit START: initiating checkout process...');
    if (!ONLINE_PAY_ENABLED) {
      setError('Online payments are currently unavailable. Please use Cash on Delivery.');
      isSubmittingRef.current = false;
      return;
    }
    setLoading(true);
    setError(null);
    interruptedRef.current = false;

    let modalOpened = false;
    try {
      // Functional Check: Prevent crash if Razorpay SDK isn't loaded yet
      if (typeof window.Razorpay === 'undefined') {
        console.error('[CheckoutForm] Razorpay SDK not loaded');
        throw new Error('Payment system is still loading. Please try again in a few seconds.');
      }

      if (!locationConfirmed) {
        throw new Error('Please drag the map pin to your exact delivery address before ordering.');
      }

      if (!formData.lat || !formData.lng) {
        throw new Error('Delivery location is required');
      }

      // STEP 1: LOCK INTENT (Create order in Supabase first, or reuse the
      // row orphaned by a dismissed popup when the cart is unchanged)
      console.log('[CheckoutForm] STEP 1: Calling createOrder...');
      const cartKey = JSON.stringify({ items, total: totalPrice + deliveryFee, phone: formData.phone });
      let orderId: string;
      if (pendingOrderRef.current && pendingOrderRef.current.cartKey === cartKey) {
        orderId = pendingOrderRef.current.orderId;
        console.log('[CheckoutForm] STEP 1 REUSE: Dismissed-popup order', orderId);
      } else {
        const result = await createOrder({
          customer_name: formData.name,
          customer_phone: formData.phone,
          delivery_address: formData.address,
          items: items,
          total_amount: totalPrice + deliveryFee,
          payment_method: 'online', // Enforced
          lat: formData.lat,
          lng: formData.lng,
          idempotency_key: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : undefined,
        });

        if (!result.success || !result.data) {
          console.error('[CheckoutForm] STEP 1 FAILURE:', result.error);
          throw new Error(result.error || 'Failed to place order');
        }
        orderId = result.data.id;
      }

      if (typeof window !== 'undefined' && formData.phone) {
        localStorage.setItem('customer_phone', formData.phone);
      }

      console.log('[CheckoutForm] STEP 1 SUCCESS: Order ID', orderId);
      pendingOrderRef.current = { orderId, cartKey };
      // STEP 2: ONLINE PAYMENT (RAZORPAY)
      console.log('[CheckoutForm] STEP 2: Calling generateRazorpayOrder...');
      const rzpData = await generateRazorpayOrder(orderId);

      if (!rzpData.success || !rzpData.razorpayOrderId) {
        throw new Error(rzpData.error || 'Failed to initialize payment');
      }

      const options = {
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: rzpData.amount,
        currency: rzpData.currency,
        name: restaurant.name,
        description: `Order #${orderId.slice(-6)}`,
        order_id: rzpData.razorpayOrderId,
        handler: async function (response: RazorpayPaymentCallback) {
          console.log('[CheckoutForm] Razorpay handler success, starting verification...', response.razorpay_payment_id);
          setLoading(true); // Ensure loading is true during verification
          try {
            // STEP 4: VERIFY SIGNATURE (Primary Hook)
            const verifyResult = await verifyPaymentSignature(response);

            if (verifyResult.success) {
              console.log('[CheckoutForm] SUCCESS: Payment verified, clearing cart and redirecting...');
              pendingOrderRef.current = null;
              clearCart();
              router.push(`/checkout/success?order_id=${orderId}`);
            } else {
              const errorMsg = verifyResult.error || 'Payment verification failed';
              console.error('[CheckoutForm] FAILURE: Verification rejected by server:', errorMsg);
              setError(errorMsg);
            }
          } catch (err) {
            console.error('[CheckoutForm] CRITICAL ERROR during signature verification:', err);
            setError('An error occurred while verifying your payment. Please contact support.');
          } finally {
            awaitingPopupRef.current = false;
            setLoading(false);
            isSubmittingRef.current = false;
          }
        },
        prefill: {
          name: formData.name,
          contact: formData.phone,
        },
        theme: {
          color: "#E11D48", // Matches our primary red-600
        },
        modal: {
          ondismiss: function () {
            console.log('[CheckoutForm] Modal dismissed by user');
            awaitingPopupRef.current = false;
            setLoading(false);
            isSubmittingRef.current = false;
          }
        },
        config: isTestMode ? {
          display: {
            // Force UPI ID field to show so user can type success@razorpay
            blocks: {
              upi: {
                name: "Pay via UPI Apps (Sandbox Friendly)",
                instruments: [
                  {
                    method: "upi",
                    // Protocols: ["vpa"] forces the UPI ID input to appear
                    protocols: ["vpa"],
                    apps: ["google_pay", "phonepe", "paytm"]
                  }
                ]
              }
            },
            sequence: ["block.upi"],
            preferences: {
              show_default_blocks: true
            }
          }
        } : undefined
      } satisfies RazorpayOptions;

      // Diagnostic check: Ensure key is present
      if (!options.key) {
        console.error('[CheckoutForm] NEXT_PUBLIC_RAZORPAY_KEY_ID is MISSING. Payment will likely fail.');
        throw new Error('Payment system configuration error (Missing Client Key). Please contact support.');
      }

      const paymentObject = new window.Razorpay(options);
      paymentObject.on('payment.failed', (response: RazorpayErrorResponse) => {
        const errorDesc = response.error.description || 'Payment failed';
        console.error('[CheckoutForm] Razorpay payment.failed event:', errorDesc);
        setError(errorDesc);
        awaitingPopupRef.current = false;
        setLoading(false);
        isSubmittingRef.current = false;
      });
      paymentObject.open();
      awaitingPopupRef.current = true;
      if (interruptedRef.current) {
        // Backgrounded before the popup opened: the window is dead on
        // arrival — reset now instead of stranding the overlay.
        resetToRetryable('Popup opened after an interruption was recorded');
      }
      modalOpened = true;

    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'An unexpected error occurred';
      console.error('[CheckoutForm] handleSubmit top-level error:', errorMessage);
      setError(errorMessage);
    } finally {
      if (!modalOpened) {
        setLoading(false);
        isSubmittingRef.current = false;
      }
    }
  };

  const handleCOD = async () => {
    if (isSubmittingRef.current) return;
    // Claim the guard synchronously: an earlier version set it only after
    // `await isBundleStale()`, so a rapid second click sailed through the
    // check during the await and placed a duplicate order (failure-path 2.5a).
    isSubmittingRef.current = true;
    if (items.length === 0) {
      isSubmittingRef.current = false;
      return;
    }
    if (await isBundleStale()) {
      setError(staleBundleMessage());
      isSubmittingRef.current = false;
      return;
    }

    console.log('[CheckoutForm] handleCOD START: initiating COD order placement...');
    setLoading(true);
    setError(null);

    try {
      if (!locationConfirmed) {
        throw new Error('Please drag the map pin to your exact delivery address before ordering.');
      }

      if (!formData.lat || !formData.lng) {
        throw new Error('Delivery location is required');
      }

      const result = await createOrder({
        customer_name: formData.name,
        customer_phone: formData.phone,
        delivery_address: formData.address,
        items: items,
        total_amount: totalPrice + deliveryFee,
        payment_method: 'cod',
        lat: formData.lat,
        lng: formData.lng,
        idempotency_key: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : undefined,
      });

      if (!result.success || !result.data) {
        throw new Error(result.error || 'Failed to place COD order');
      }

      if (typeof window !== 'undefined' && formData.phone) {
        localStorage.setItem('customer_phone', formData.phone);
      }

      console.log('[CheckoutForm] COD SUCCESS: Order ID', result.data.id);
      clearCart();
      router.push(`/checkout/success?order_id=${result.data.id}`);
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'An unexpected error occurred';
      console.error('[CheckoutForm] handleCOD error:', errorMsg);
      setError(errorMsg);
    } finally {
      setLoading(false);
      isSubmittingRef.current = false;
    }
  };

  if (!mounted) return <div className="h-96 flex items-center justify-center"><Loader2 className="animate-spin text-primary" /></div>;

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Contact Information */}
      <section className="bg-white p-4 sm:p-6 rounded-bento border-2 border-slate-100 shadow-md">
        <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
          <User className="text-primary" size={20} />
          Contact Info
        </h2>

        <div className="space-y-4">
          <div>
            <label htmlFor="customer-name" className="block text-xs font-black uppercase tracking-widest text-slate-400 mb-2 cursor-pointer">Full Name</label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
              <input
                id="customer-name"
                name="name"
                autoComplete="name"
                required
                type="text"
                placeholder="John Doe"
                className="w-full pl-10 pr-4 py-4 bg-gray-50 border-2 border-slate-100 rounded-2xl focus:ring-4 focus:ring-primary/10 focus:border-primary transition-all outline-none font-bold text-gray-900"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label htmlFor="customer-phone" className="block text-xs font-black uppercase tracking-widest text-slate-400 mb-2 cursor-pointer">Phone Number</label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
              <input
                id="customer-phone"
                name="phone"
                autoComplete="tel"
                inputMode="numeric"
                required
                type="tel"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                placeholder="9876543210"
                className="w-full pl-10 pr-4 py-4 bg-gray-50 border-2 border-slate-100 rounded-2xl focus:ring-4 focus:ring-primary/10 focus:border-primary transition-all outline-none font-bold text-gray-900"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Delivery Address */}
      <section className="bg-white p-4 sm:p-6 rounded-bento border-2 border-slate-100 shadow-md">
        <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
          <MapPin className="text-primary" size={20} />
          Delivery Address
        </h2>

        <div>
          <label htmlFor="delivery-address" className="sr-only">Complete Delivery Address</label>
          <textarea
            id="delivery-address"
            name="address"
            autoComplete="street-address"
            required
            rows={3}
            placeholder="Complete Address (Flat No, Street, Landmark)"
            className="w-full px-4 py-4 bg-gray-50 border-2 border-slate-100 rounded-2xl focus:ring-4 focus:ring-primary/10 focus:border-primary transition-all outline-none resize-none font-bold text-gray-900"
            value={formData.address}
            onChange={(e) => setFormData({ ...formData, address: e.target.value })}
          />
        </div>

        <div className="mt-4 p-4 bg-primary/5 border border-primary/20 rounded-2xl">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-2">
            <label className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Navigation size={16} className="text-primary shrink-0" />
              <span className="flex flex-wrap items-center gap-2">
                Delivery Pinpoint
                <span className="text-[10px] text-primary bg-primary/10 px-2 py-0.5 rounded whitespace-nowrap">Required</span>
              </span>
            </label>
            <button
              type="button"
              onClick={detectLocation}
              disabled={isLocating}
              className="text-white bg-primary hover:bg-primary/90 text-xs font-bold px-4 py-3 sm:py-2 rounded-xl transition-all shadow-sm active:scale-95 w-full sm:w-auto disabled:opacity-50"
            >
              {isLocating ? 'Detecting...' : 'Detect Location'}
            </button>
          </div>
          {locationStatus.message && (
            <p className={`text-xs font-bold mt-2 ${locationStatusClasses(locationStatus.type)}`}>
              {locationStatus.message}
            </p>
          )}
          {formData.lat && formData.lng && (
            <input type="hidden" name="lat" value={formData.lat} />
          )}
          {showMap && ((formData.lat && formData.lng) || mapPreview) && (
            <div className="mt-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
                📍 Drag the pin to adjust your exact location
              </p>
              {mapLoadError ? (
                <div className="w-full p-4 bg-amber-50 border-2 border-amber-200 rounded-2xl text-amber-800 text-xs font-bold">
                  {mapLoadError}
                </div>
              ) : (
                <div
                  ref={mapRef}
                  className="w-full h-48 sm:h-64 rounded-2xl border-2 border-slate-100 shadow-md"
                />
              )}
            </div>
          )}
        </div>

      </section>

      {/* Payment Information Note */}
      <section className="bg-white p-6 rounded-bento border-2 border-slate-50 shadow-sm relative overflow-hidden">
        {isTestMode && (
          <div className="absolute top-0 right-0 bg-amber-500 text-white text-[8px] font-black px-3 py-1 rounded-bl-xl uppercase tracking-widest animate-pulse">
            Sandbox Mode
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 text-primary bg-primary/5 p-4 rounded-2xl border-2 border-primary/20">
          <CreditCard size={24} strokeWidth={3} className="shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-widest truncate sm:whitespace-normal">Secure Online Payment</p>
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-tight break-words">Powered by Razorpay • Cards, UPI, Netbanking</p>
          </div>
        </div>

        {isTestMode && (
          <div className="mt-4 p-3 bg-amber-50 border border-amber-100 rounded-xl">
            <p className="text-[10px] font-bold text-amber-800 uppercase tracking-tight mb-1">⚠️ Sandbox Scan Limitation</p>
            <p className="text-[9px] text-amber-600 font-bold leading-tight">
              Real apps like PhonePe cannot scan Test QRs. To test UPI, select <span className="text-amber-700">UPI ID / VPA</span> in the modal and type <span className="bg-amber-100 px-1 rounded font-black text-amber-800">success@razorpay</span>
            </p>
          </div>
        )}
      </section>

      {/* Order Summary */}
      <section className="bg-white p-4 sm:p-6 rounded-bento border-2 border-slate-100 shadow-md space-y-3">
        <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
          <ShoppingBag className="text-primary" size={20} />
          Order Summary
        </h2>
        <div className="flex justify-between text-sm font-bold text-slate-600">
          <span>Items Total</span>
          <span>₹{totalPrice}</span>
        </div>
        {offerResult.discountAmount > 0 && (() => {
          const discOffer = activeOffers.find(o => o.type === 'discount_percent');
          if (!discOffer) return null;
          const pct = discOffer.config.percent ?? 0;
          const cap = discOffer.config.max_amount;
          const label = cap ? `${pct}% off (capped at ₹${cap})` : `${pct}% off`;
          return (
            <div className="flex justify-between text-sm font-bold text-green-600">
              <span className="flex items-center gap-1"><Percent size={14} />{label}</span>
              <span>-₹{offerResult.discountAmount}</span>
            </div>
          );
        })()}
        <div className="flex justify-between text-sm font-bold text-slate-600">
          <span>
            {offerResult.finalDeliveryFee === 0 && deliveryFee > 0 && activeOffers.some(o => o.type === 'free_delivery')
              ? <span className="flex items-center gap-1 text-green-600"><Truck size={14} />Delivery</span>
              : 'Delivery Fee'}
          </span>
          <span>
            {offerResult.finalDeliveryFee === 0 && deliveryFee > 0 && activeOffers.some(o => o.type === 'free_delivery')
              ? <span className="line-through text-slate-400 mr-1">₹{deliveryFee}</span>
              : null}
            {offerResult.finalDeliveryFee === 0 && deliveryFee > 0 && activeOffers.some(o => o.type === 'free_delivery')
              ? <span className="text-green-600 font-black">Free</span>
              : deliveryFee > 0
                ? `₹${deliveryFee}`
                : locationStatus.message.includes('confirmed at checkout')
                  ? 'Will be calculated at checkout'
                  : 'Free / Calculated at detection'}
          </span>
        </div>
        <div className="border-t-2 border-slate-100 pt-3 flex justify-between text-lg font-black text-gray-900">
          <span>Grand Total</span>
          <span>₹{offerResult.finalTotal}</span>
        </div>
        {offerResult.appliedOffers.length > 0 && (
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 text-[10px] font-bold text-primary bg-primary/5 px-3 py-1.5 rounded-xl">
              <Tag size={12} /> {offerResult.appliedOffers.length} offer{offerResult.appliedOffers.length > 1 ? 's' : ''} applied
            </div>
            <button
              type="button"
              onClick={fetchOffers}
              disabled={offersLoading}
              className="flex items-center gap-1 text-[10px] font-bold text-gray-400 hover:text-primary transition-colors"
            >
              <RefreshCw size={12} className={offersLoading ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="bg-red-50 text-red-500 p-4 rounded-xl text-sm font-bold border border-red-100">
          {error}
        </div>
      )}

      {ONLINE_PAY_ENABLED && (
        <motion.button
          whileTap={{ scale: 0.98 }}
          disabled={loading || items.length === 0 || !formData.lat || !formData.lng || !isRazorpayReady}
          type="submit"
          className="w-full py-4 bg-primary text-white rounded-2xl font-black text-xl shadow-xl shadow-primary/30 flex items-center justify-center gap-3 disabled:opacity-50 disabled:grayscale transition-all"
        >
          {loading ? (
            <Loader2 className="animate-spin" size={24} />
          ) : (
            <>
              <CreditCard size={24} />
              Pay & Order • Rs {offerResult.finalTotal}
            </>
          )}
        </motion.button>
      )}

      <motion.button
        whileTap={{ scale: 0.98 }}
        disabled={loading || items.length === 0 || !formData.lat || !formData.lng}
        type="button"
        onClick={handleCOD}
        className="w-full py-4 bg-slate-900 text-white rounded-2xl font-bold text-lg shadow-xl flex items-center justify-center gap-3 disabled:opacity-50 disabled:grayscale transition-all mt-4 border-2 border-slate-800 relative overflow-hidden group"
      >
        <div className="absolute inset-0 bg-gradient-to-r from-red-500/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
        {loading ? (
          <Loader2 className="animate-spin" size={24} />
        ) : (
          <>
            <Navigation size={20} className="text-red-400" />
            <span>Cash on Delivery</span>
          </>
        )}
      </motion.button>

      <Script
        id="razorpay-checkout-js"
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onLoad={() => {
          console.log('[CheckoutForm] Razorpay SDK loaded');
          setIsRazorpayReady(true);
        }}
        onError={() => {
          console.error('[CheckoutForm] Razorpay SDK failed to load');
        }}
      />

      <Script
        id="google-maps-js"
        src={`https://maps.googleapis.com/maps/api/js?key=${process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || ''}`}
        strategy="lazyOnload"
        onLoad={() => {
          console.log('[GoogleMap] script loaded successfully');
          setIsMapScriptLoaded(true);
          setMapLoadError(null);
        }}
        onError={() => {
          console.error('[GoogleMap] script failed to load');
          setIsMapScriptLoaded(false);
          setMapLoadError('Google Maps failed to load. Please check your connection or try again.');
        }}
      />


      {/* Functional Loading Overlay */}
      <AnimatePresence>
        {loading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex flex-col items-center justify-center p-6 text-center overscroll-contain"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white rounded-3xl p-8 max-w-xs w-full shadow-2xl"
            >
              <Loader2 className="animate-spin text-primary mx-auto mb-4" size={48} />
              <h3 className="text-xl font-black text-gray-900 mb-2 uppercase tracking-tight">Securing Order</h3>
              <p className="text-gray-500 text-sm font-bold uppercase tracking-widest leading-tight">
                Please do not refresh or close this window…
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </form>
  );
}
