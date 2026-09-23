import { Minus, Plus } from "lucide-react";
import { hapticTap } from "../../lib/haptics";

interface AmountStepperProps {
  value: number;
  onChange: (value: number) => void;
  // The fare to compare against — shown as "12% below the listed fare".
  reference?: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
}

export default function AmountStepper({ value, onChange, reference, min = 10, max = 10_000, step = 5, label }: AmountStepperProps) {
  const set = (next: number) => {
    hapticTap();
    onChange(Math.min(max, Math.max(min, next)));
  };

  const diff = reference ? Math.round(((value - reference) / reference) * 100) : null;

  return (
    <div className="flex flex-col items-center gap-2" role="group" aria-label={label}>
      <div className="flex items-center gap-5">
        <button
          type="button"
          onClick={() => set(value - step)}
          disabled={value <= min}
          aria-label={`Decrease by ${step}`}
          className="h-12 w-12 rounded-full border-2 border-border bg-white flex items-center justify-center text-text disabled:opacity-40 active:bg-slate-100"
        >
          <Minus size={22} />
        </button>
        <div className="min-w-[110px] text-center font-display text-4xl font-extrabold text-text tabular-nums" aria-live="polite">
          ৳{value}
        </div>
        <button
          type="button"
          onClick={() => set(value + step)}
          disabled={value >= max}
          aria-label={`Increase by ${step}`}
          className="h-12 w-12 rounded-full border-2 border-border bg-white flex items-center justify-center text-text disabled:opacity-40 active:bg-slate-100"
        >
          <Plus size={22} />
        </button>
      </div>
      {reference !== undefined && (
        <div className="text-xs font-semibold text-slate-600">
          {diff === 0 ? "Same as the listed fare" : diff! < 0 ? `${Math.abs(diff!)}% below the listed ৳${reference}` : `${diff}% above the listed ৳${reference}`}
        </div>
      )}
    </div>
  );
}
