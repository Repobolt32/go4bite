"use client";

interface SavedAddress {
  id: string;
  label: string;
  address: string;
  lat: number;
  lng: number;
  distanceKm: number;
  savedAt: number;
}

interface AddressPickerProps {
  addresses: SavedAddress[];
  selectedId: string | null;
  onSelect: (addr: SavedAddress) => void;
  onRemove: (id: string) => void;
  canSave: boolean;
  saving: boolean;
  saveError: string | null;
  label: string;
  onLabelChange: (v: string) => void;
  onSave: () => void;
}

export default function AddressPicker({
  addresses,
  selectedId,
  onSelect,
  onRemove,
  canSave,
  saving,
  saveError,
  label,
  onLabelChange,
  onSave,
}: AddressPickerProps) {
  return (
    <div className="mt-4 space-y-2">
      {addresses.length > 0 && (
        <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Saved addresses</p>
      )}
      {addresses.map((a) => (
        <div key={a.id} className="flex items-center gap-2 bg-gray-50 border-2 border-slate-100 rounded-2xl px-3 py-2">
          <input
            type="radio"
            id={`address-radio-${a.id}`}
            data-testid={`address-radio-${a.id}`}
            name="saved-address"
            checked={selectedId === a.id}
            onChange={() => onSelect(a)}
            className="w-4 h-4 accent-primary"
            aria-label={`${a.label} — saved address`}
          />
          <label htmlFor={`address-radio-${a.id}`} className="min-w-0 flex-1 cursor-pointer">
            <span className="block text-sm font-bold text-gray-900 truncate">{a.label}</span>
            <span className="block text-[10px] text-slate-500 truncate">{a.address}</span>
          </label>
          <button
            type="button"
            data-testid={`address-remove-${a.id}`}
            aria-label={`Remove ${a.label}`}
            onClick={() => onRemove(a.id)}
            className="text-slate-400 hover:text-red-500 text-xs font-bold px-2"
          >
            ✕
          </button>
        </div>
      ))}
      {canSave && (
        <div className="space-y-2">
          <input
            type="text"
            value={label}
            maxLength={30}
            onChange={(e) => onLabelChange(e.target.value)}
            placeholder="Save this pin as… (Home, Office)"
            aria-label="Save this pin as"
            className="w-full px-3 py-2 bg-gray-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
          />
          <button
            type="button"
            data-testid="save-address-row"
            onClick={onSave}
            disabled={saving || !label.trim()}
            className="text-white bg-primary hover:bg-primary/90 text-xs font-bold px-4 py-2 rounded-xl transition-all shadow-sm active:scale-95 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save this address'}
          </button>
          {saveError && <p className="text-xs font-bold text-amber-600">{saveError}</p>}
        </div>
      )}
    </div>
  );
}
