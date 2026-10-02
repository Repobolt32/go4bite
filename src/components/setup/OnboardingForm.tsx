'use client';

import { useState } from 'react';
import { provisionRestaurant, type ProvisionResult } from '@/app/actions/onboardingActions';
import { slugifyResto, validateOnboardingInput, type OnboardingInput, type MenuDraftItem } from '@/types/onboarding';
import MapPinPicker from '@/components/setup/MapPinPicker';
import MenuPhotoStep from '@/components/setup/MenuPhotoStep';
import MenuReviewTable from '@/components/setup/MenuReviewTable';

type Props = {
  apiKey?: string;
};

export default function OnboardingForm({ apiKey }: Props) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [tagline, setTagline] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [radiusKm, setRadiusKm] = useState(7);
  const [trialDays, setTrialDays] = useState(7);
  const [supabaseUrl, setSupabaseUrl] = useState('https://abc.supabase.co');
  const [supabasePublishableKey, setSupabasePublishableKey] = useState('pub');
  const [supabaseSecretKey, setSupabaseSecretKey] = useState('sec');
  const [razorpayKeyId, setRazorpayKeyId] = useState('');
  const [razorpayKeySecret, setRazorpayKeySecret] = useState('');
  const [razorpayWebhookSecret, setRazorpayWebhookSecret] = useState('');
  const [mapsKey, setMapsKey] = useState('');
  const [deployUrl, setDeployUrl] = useState('');
  const [token, setToken] = useState('');

  const [menuDraft, setMenuDraft] = useState<MenuDraftItem[] | null>(null);
  const [menuConfirmed, setMenuConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ProvisionResult | null>(null);

  const handleNameChange = (v: string) => {
    setName(v);
    if (!slugEdited) setSlug(slugifyResto(v));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const draft = menuConfirmed && menuDraft ? menuDraft : undefined;
    const input: OnboardingInput = {
      slug: slug || slugifyResto(name),
      name, tagline, city, phone, lat, lng, radiusKm: Number(radiusKm), trialDays: Number(trialDays),
      adminPassword, supabaseUrl, supabasePublishableKey, supabaseSecretKey,
      razorpayKeyId: razorpayKeyId || undefined,
      razorpayKeySecret: razorpayKeySecret || undefined,
      razorpayWebhookSecret: razorpayWebhookSecret || undefined,
      mapsKey: mapsKey || undefined,
      deployUrl: deployUrl || undefined,
      menuDraft: draft,
    };
    const errs = validateOnboardingInput(input);
    if (errs.length) {
      setError(`Invalid fields: ${errs.join(', ')}`);
      return;
    }
    if (!token) {
      setError('Invalid fields: token');
      return;
    }
    setSubmitting(true);
    try {
      const res = await provisionRestaurant(input, token);
      if (res.success && res.data) setResult(res.data);
      else setError(res.error ?? 'Failed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (result) {
    return (
      <div className="max-w-xl mx-auto bg-white/[0.03] backdrop-blur-2xl border border-white/10 p-8 rounded-[2.5rem] space-y-4">
        <h2 className="text-2xl font-black text-white">Restaurant created</h2>
        <p className="text-sm text-gray-400">Slug: <span className="text-white font-mono">{result.slug}</span></p>
        <div className="p-3 bg-black/40 rounded-xl">
          <code className="text-primary text-sm">{result.cloneCommand}</code>
        </div>
        <p className="text-sm text-gray-400">Admin password: <span className="text-white font-mono">{result.adminPassword}</span></p>
        <p className="text-sm text-gray-400">Expiry: {result.expiryDate}</p>
        <p className="text-sm text-gray-400">Menu items: {result.menuItems}</p>
        <ol className="text-sm text-gray-500 list-decimal list-inside space-y-1 pt-2">
          <li><code>cd ../go4bite-{result.slug}</code></li>
          <li><code>npm run dev</code> to smoke-test</li>
          <li>Deploy to Vercel</li>
          <li>Open the customer link + log into <code>/admin/orders</code></li>
        </ol>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="max-w-2xl mx-auto space-y-6 bg-white/[0.03] backdrop-blur-2xl border border-white/10 p-8 rounded-[2.5rem]">
      <h1 className="text-2xl font-black text-white">Setup a new restaurant</h1>

      {error && <p className="text-red-400 text-sm bg-red-500/10 p-3 rounded-xl"> {error} </p>}

      <label className="block text-xs font-bold uppercase text-gray-500">
        Restaurant name
        <input aria-label="Restaurant name" value={name} onChange={(e) => handleNameChange(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <label className="block text-xs font-bold uppercase text-gray-500">
        Slug
        <input aria-label="Slug" value={slug} onChange={(e) => { setSlug(e.target.value); setSlugEdited(true); }} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" placeholder="auto from name" />
      </label>

      <label className="block text-xs font-bold uppercase text-gray-500">
        Tagline
        <input aria-label="Tagline" value={tagline} onChange={(e) => setTagline(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <label className="block text-xs font-bold uppercase text-gray-500">
        City
        <input aria-label="City" value={city} onChange={(e) => setCity(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <label className="block text-xs font-bold uppercase text-gray-500">
        Phone
        <input aria-label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919876543210" className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <label className="block text-xs font-bold uppercase text-gray-500">
        Admin password
        <input aria-label="Admin password" type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-bold uppercase text-gray-500">
          Radius km
          <input aria-label="Radius" type="number" value={radiusKm} onChange={(e) => setRadiusKm(Number(e.target.value))} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" />
        </label>
        <label className="block text-xs font-bold uppercase text-gray-500">
          Trial days
          <input aria-label="Trial days" type="number" value={trialDays} onChange={(e) => setTrialDays(Number(e.target.value))} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" />
        </label>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-bold uppercase text-gray-500">Location</p>
        <MapPinPicker apiKey={apiKey} initial={{ lat, lng }} onChange={(p) => { setLat(p.lat); setLng(p.lng); }} />
      </div>

      <label className="block text-xs font-bold uppercase text-gray-500">
        Supabase URL
        <input aria-label="Supabase URL" value={supabaseUrl} onChange={(e) => setSupabaseUrl(e.target.value)} placeholder="https://abc.supabase.co" className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>
      <label className="block text-xs font-bold uppercase text-gray-500">
        Supabase Publishable Key
        <input aria-label="Supabase Publishable Key" value={supabasePublishableKey} onChange={(e) => setSupabasePublishableKey(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>
      <label className="block text-xs font-bold uppercase text-gray-500">
        Supabase Secret Key
        <input aria-label="Supabase Secret Key" value={supabaseSecretKey} onChange={(e) => setSupabaseSecretKey(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <details className="text-xs text-gray-500">
        <summary className="cursor-pointer uppercase font-bold">Optional (Razorpay, Maps, Deploy)</summary>
        <div className="space-y-3 mt-3">
          <label className="block">Razorpay Key Id<input aria-label="Razorpay Key Id" value={razorpayKeyId} onChange={(e) => setRazorpayKeyId(e.target.value)} className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" /></label>
          <label className="block">Razorpay Key Secret<input aria-label="Razorpay Key Secret" value={razorpayKeySecret} onChange={(e) => setRazorpayKeySecret(e.target.value)} className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" /></label>
          <label className="block">Razorpay Webhook Secret<input aria-label="Razorpay Webhook Secret" value={razorpayWebhookSecret} onChange={(e) => setRazorpayWebhookSecret(e.target.value)} className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" /></label>
          <label className="block">Google Maps Key<input aria-label="Google Maps Key" value={mapsKey} onChange={(e) => setMapsKey(e.target.value)} className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" /></label>
          <label className="block">Deploy URL<input aria-label="Deploy URL" value={deployUrl} onChange={(e) => setDeployUrl(e.target.value)} placeholder="https://..." className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" /></label>
        </div>
      </details>

      <MenuPhotoStep token={token} onExtract={(items) => { setMenuDraft(items); setMenuConfirmed(false); }} />
      {menuDraft && (
        <MenuReviewTable
          items={menuDraft}
          onChange={(next) => { setMenuDraft(next); setMenuConfirmed(false); }}
          onUse={() => setMenuConfirmed(true)}
        />
      )}
      <p className="text-xs text-gray-500">
        Skip this step to start with a sample menu — edit it later in the admin dashboard.
      </p>

      <label className="block text-xs font-bold uppercase text-gray-500">
        Setup token
        <input aria-label="Setup token" value={token} onChange={(e) => setToken(e.target.value)} className="w-full mt-1 p-3 bg-white/5 border border-white/10 rounded-xl text-white" required />
      </label>

      <button type="submit" disabled={submitting} className="w-full py-4 bg-primary text-white rounded-2xl font-black disabled:opacity-50">
        {submitting ? 'Creating…' : 'Create restaurant'}
      </button>
    </form>
  );
}
